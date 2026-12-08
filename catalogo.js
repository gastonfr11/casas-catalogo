// La parte del Catalogo que no dibuja: abrir la clave del repositorio con usuario y contrasena, leer
// del repositorio privado, guardar las marcas y armar las vistas. La carga la pagina tal cual y la prueban las pruebas de Node.

// Cada usuario guarda la clave cifrada con su contrasena (ADR 0002): PBKDF2 con SHA-256 y AES-GCM, con WebCrypto
const ITERACIONES = 600000;  // la recomendacion de OWASP para PBKDF2-SHA256: frena a quien pruebe contrasenas contra la pagina publica
export const CONTRASENA_MIN = 16;

const texto = new TextEncoder();
const a64 = bytes => btoa(Array.from(bytes, b => String.fromCharCode(b)).join(""));
const de64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function llave(contrasena, sal, iteraciones) {
  const base = await crypto.subtle.importKey("raw", texto.encode(contrasena), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: sal, iterations: iteraciones },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export const nombre = usuario => usuario.trim().toLowerCase();

export async function cifrar(clave, contrasena) {
  if (contrasena.length < CONTRASENA_MIN) throw new Error(`la contraseña tiene que tener al menos ${CONTRASENA_MIN} caracteres`);
  const sal = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const cifrada = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await llave(contrasena, sal, ITERACIONES), texto.encode(clave));
  return { iteraciones: ITERACIONES, sal: a64(sal), iv: a64(iv), clave: a64(new Uint8Array(cifrada)) };
}

export class Incorrectos extends Error {
  constructor() { super("usuario o contraseña incorrectos"); }
}

// Entrar es descifrar: si no descifra, el usuario o la contrasena estan mal
export async function abrir(usuarios, usuario, contrasena) {
  const u = Object.hasOwn(usuarios, nombre(usuario)) && usuarios[nombre(usuario)];
  if (!u) throw new Incorrectos();
  try {
    const clave = await crypto.subtle.decrypt({ name: "AES-GCM", iv: de64(u.iv) },
      await llave(contrasena, de64(u.sal), u.iteraciones), de64(u.clave));
    return new TextDecoder().decode(clave);
  } catch {
    throw new Incorrectos();
  }
}

// Los datos viven en el repositorio privado (ADR 0001) y se leen con su API de contenidos
const REPO = "https://api.github.com/repos/gastonfr11/casas/contents/";

export class AccesoVencido extends Error {
  constructor() { super("Tu acceso venció: pedí un usuario nuevo."); this.name = "AccesoVencido"; }
}

const cabeceras = (clave, formato) => ({
  Authorization: `Bearer ${clave}`, Accept: formato, "X-GitHub-Api-Version": "2022-11-28" });

function comprobar(r, ruta) {
  // 401: la clave vencio o se borro; 404: la clave ya no alcanza a este repositorio
  if (r.status === 401 || r.status === 404) throw new AccesoVencido();
  if (!r.ok) throw new Error(`GitHub respondió ${r.status} al pedir ${ruta}.`);
  return r;
}

async function archivo(clave, ruta, pedir) {
  return (await comprobar(await pedir(REPO + ruta, { headers: cabeceras(clave, "application/vnd.github.raw+json") }), ruta)).json();
}

// marcas.json: {link de una Publicacion: "favorita" | "descartada"}. Lo escribe solo esta pagina; la busqueda lo lee.
// Se lee con su sha, que GitHub pide para guardar encima. Sin cache: un sha viejo haria fallar el guardado.
async function leerMarcas(clave, pedir) {
  const r = comprobar(await pedir(REPO + "marcas.json", { cache: "no-store", headers: cabeceras(clave, "application/vnd.github+json") }), "marcas.json");
  const { sha, content } = await r.json();
  return { sha, marcas: JSON.parse(new TextDecoder().decode(de64(content))) };
}

export async function leer(clave, pedir = fetch) {
  const [catalogo, ultima, { marcas }] = await Promise.all(
    [archivo(clave, "catalogo.json", pedir), archivo(clave, "ultima.json", pedir), leerMarcas(clave, pedir)]);
  return { casas: catalogo.casas.sort((a, b) => b.puntos - a.puntos), ultima, marcas };
}

const links = casa => [casa.link, ...(casa.tambien || "").split(" ").filter(Boolean)];

// La marca de la Casa es la de cualquiera de sus Publicaciones, y Favorita si hay de las dos (igual que en la busqueda)
export function marcaDe(casa, marcas) {
  const m = links(casa).map(l => Object.hasOwn(marcas, l) && marcas[l]);
  return m.includes("favorita") ? "favorita" : m.includes("descartada") ? "descartada" : null;
}

// Cambia la marca de una Casa en marcas (null la deja Sin revisar). Queda en una sola de sus Publicaciones.
export function aplicar(marcas, casa, marca) {
  for (const l of links(casa)) delete marcas[l];
  if (marca) marcas[casa.link] = marca;
  return marcas;
}

// Guarda la marca de una Casa. Si otra persona guardo despues de que se leyo, GitHub responde 409:
// se vuelve a leer, se aplica de nuevo y se reintenta, asi no se pisa su marca.
export async function marcar(clave, casa, marca, pedir = fetch) {
  for (let intento = 0; intento < 4; intento++) {
    if (intento) await new Promise(listo => setTimeout(listo, 300 * intento));
    const { sha, marcas } = await leerMarcas(clave, pedir);
    aplicar(marcas, casa, marca);
    const r = await pedir(REPO + "marcas.json", { method: "PUT", headers: cabeceras(clave, "application/vnd.github+json"),
      body: JSON.stringify({ message: `${marca === "favorita" ? "Favorita" : marca === "descartada" ? "Descartada" : "Sin revisar"}: ${casa.link}`,
                             content: a64(texto.encode(JSON.stringify(marcas, null, 1) + "\n")), sha }) });
    if (r.status !== 409) {
      comprobar(r, "marcas.json");
      return marcas;
    }
  }
  throw new Error("Varias personas estaban marcando a la vez.");
}

// Las vistas del Catalogo. Nueva: aparecio en la ultima busqueda. Las Descartadas salen de todas menos la suya.
export function vistas(casas, marcas, ultimaFecha) {
  const v = { "sin-revisar": [], favoritas: [], nuevas: [], descartadas: [] };
  for (const c of casas) {
    const m = marcaDe(c, marcas);
    v[m === "favorita" ? "favoritas" : m === "descartada" ? "descartadas" : "sin-revisar"].push(c);
    if (m !== "descartada" && c.desde === ultimaFecha) v.nuevas.push(c);
  }
  return v;
}
