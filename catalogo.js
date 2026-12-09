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

// Los dos archivos que escribe solo esta pagina y la busqueda lee:
// marcas.json: {link de una Publicacion: "favorita" | "descartada"};
// repetidas.json: {misma: [grupos de links], distintas: [grupos de links]}.
// Se leen con su sha, que GitHub pide para guardar encima. Sin cache: un sha viejo haria fallar el guardado.
async function leerConSha(clave, ruta, pedir) {
  const r = comprobar(await pedir(REPO + ruta, { cache: "no-store", headers: cabeceras(clave, "application/vnd.github+json") }), ruta);
  const { sha, content } = await r.json();
  return { sha, datos: JSON.parse(new TextDecoder().decode(de64(content))) };
}

// Si otra persona guardo despues de que se leyo, GitHub responde 409: se vuelve a leer, se aplica el cambio
// de nuevo y se reintenta, asi no se pisa lo suyo. Devuelve los datos guardados.
async function guardar(clave, ruta, cambiar, mensaje, pedir) {
  for (let intento = 0; intento < 4; intento++) {
    if (intento) await new Promise(listo => setTimeout(listo, 300 * intento));
    const { sha, datos } = await leerConSha(clave, ruta, pedir);
    cambiar(datos);
    const r = await pedir(REPO + ruta, { method: "PUT", headers: cabeceras(clave, "application/vnd.github+json"),
      body: JSON.stringify({ message: mensaje, content: a64(texto.encode(JSON.stringify(datos, null, 1) + "\n")), sha }) });
    if (r.status !== 409) {
      comprobar(r, ruta);
      return datos;
    }
  }
  throw new Error("Varias personas estaban guardando a la vez.");
}

export async function leer(clave, pedir = fetch) {
  const [catalogo, ultima, marcas, repetidas] = await Promise.all([archivo(clave, "catalogo.json", pedir),
    archivo(clave, "ultima.json", pedir), leerConSha(clave, "marcas.json", pedir), leerConSha(clave, "repetidas.json", pedir)]);
  return { casas: catalogo.casas, posibles: catalogo.posibles || [], ultima, marcas: marcas.datos, repetidas: repetidas.datos };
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

// Guarda la marca de una Casa
export function marcar(clave, casa, marca, pedir = fetch) {
  return guardar(clave, "marcas.json", marcas => aplicar(marcas, casa, marca),
    `${marca === "favorita" ? "Favorita" : marca === "descartada" ? "Descartada" : "Sin revisar"}: ${casa.link}`, pedir);
}

// Anota en repetidas lo que el Grupo decidio de una Posible repetida (links: los de sus Casas): "misma" o "distintas".
// La ultima decision manda: se borra la contraria sobre esas mismas Publicaciones, si no la busqueda no podria aplicarla.
export function aplicarDecision(repetidas, links, decision) {
  const otra = decision === "misma" ? "distintas" : "misma", estas = new Set(links);
  repetidas[otra] = (repetidas[otra] || []).filter(g => g.filter(l => estas.has(l)).length < 2);
  (repetidas[decision] ||= []).push(links);
  return repetidas;
}

// Guarda la decision sobre una Posible repetida
export function decidirRepetida(clave, links, decision, pedir = fetch) {
  return guardar(clave, "repetidas.json", repetidas => aplicarDecision(repetidas, links, decision),
    `Repetidas, ${decision === "misma" ? "es la misma" : "son distintas"}: ${links.join(" ")}`, pedir);
}

// Las Posibles repetidas que faltan decidir, cada una con sus Casas. Las que ya decidio el Grupo, aunque la busqueda
// todavia no las haya aplicado, no se vuelven a preguntar.
export function posiblesRepetidas(grupos, casas, repetidas) {
  const porLink = new Map(casas.map(c => [c.link, c]));
  const decididas = [...(repetidas.misma || []), ...(repetidas.distintas || [])].map(g => new Set(g));
  return (grupos || []).map(g => g.filter(l => porLink.has(l)))
    .filter(g => g.length > 1 && !decididas.some(d => g.every(l => d.has(l))))
    .map(g => g.map(l => porLink.get(l)));
}

export const PORTALES = { infocasas: "InfoCasas", gallito: "Gallito", century21: "Century 21", veocasas: "Veocasas", casasymas: "Casas y Más", tucasaenuruguay: "Tu Casa en Uruguay", casasweb: "casasweb" };
export const portalDe = link => {
  try { return PORTALES[new URL(link).hostname.replace(/^www\./, "").split(".")[0]] || "otro Portal"; } catch { return "otro Portal"; }
};

// Filtros sin poner. Los numeros vacios son null; extras: patio, barbacoa, jardin, luminoso.
export const FILTROS = { texto: "", barrio: "", portal: "", precioMax: null, kmMax: null, dormMin: null, banosMin: null,
                         extras: [], soloPublicadas: false, soloConfirmadas: false, orden: "puntaje" };

// sin tildes ni mayusculas: "Union" de un Portal es "Unión" de otro
export const comparable = s => String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
// un dato que falta vale lo que se le pase: Infinity lo deja fuera de un tope y al final de un orden creciente
const valor = (n, falta) => n == null || n === "" ? falta : Number(n);

function cumple(c, f) {
  return (!f.texto || comparable(`${c.barrio} ${c.titulo}`).includes(comparable(f.texto)))
    && (!f.barrio || comparable(c.barrio) === comparable(f.barrio))
    && (!f.portal || links(c).some(l => portalDe(l) === f.portal))
    && (f.precioMax == null || c.precio <= f.precioMax)
    && (f.kmMax == null || valor(c.km, Infinity) <= f.kmMax)
    && (f.dormMin == null || Number(c.dorm) >= f.dormMin)
    && (f.banosMin == null || Number(c.banos) >= f.banosMin)
    && f.extras.every(x => c[x] === true)
    && (!f.soloPublicadas || c.disponible !== false)
    && (!f.soloConfirmadas || !c.sin_confirmar?.length);
}

// Lo que no se sabe (distancia, metros) va al final
const ORDENES = {
  puntaje: (a, b) => b.puntos - a.puntos || valor(a.km, Infinity) - valor(b.km, Infinity) || a.precio - b.precio,
  precio: (a, b) => a.precio - b.precio,
  "-precio": (a, b) => b.precio - a.precio,
  km: (a, b) => valor(a.km, Infinity) - valor(b.km, Infinity),
  "-m2": (a, b) => valor(b.m2, -Infinity) - valor(a.m2, -Infinity),
  recientes: (a, b) => (b.desde || "").localeCompare(a.desde || ""),
};

// Las vistas del Catalogo, con los filtros y el orden puestos. Nueva: aparecio en la ultima busqueda.
// Las Descartadas salen de todas menos la suya.
// linkPrimera: el link de una Publicacion (el enlace de Telegram). Su Casa va primera en sus vistas aunque los filtros la
// escondan, y v.primera dice en que vista quedo.
export function vistas(casas, marcas, ultimaFecha, filtros = FILTROS, linkPrimera = null) {
  const v = { "sin-revisar": [], favoritas: [], nuevas: [], descartadas: [] };
  const orden = ORDENES[filtros.orden] || ORDENES.puntaje;
  const destacada = linkPrimera && casas.find(c => links(c).includes(linkPrimera));
  // dos datos que faltan dan Infinity - Infinity = NaN: cuentan como iguales
  const resto = casas.filter(c => c !== destacada && cumple(c, filtros)).sort((a, b) => orden(a, b) || 0);
  for (const c of destacada ? [destacada, ...resto] : resto) {
    const m = marcaDe(c, marcas);
    const vista = m === "favorita" ? "favoritas" : m === "descartada" ? "descartadas" : "sin-revisar";
    v[vista].push(c);
    if (m !== "descartada" && c.desde === ultimaFecha) v.nuevas.push(c);
    if (c === destacada) v.primera = vista;
  }
  return v;
}

// Lo que va al mapa: las Casas con ubicacion. Las de Ubicacion aproximada (el centro de su barrio) se marcan aparte.
export const enMapa = casas => casas.filter(c => c.lat != null && c.lon != null)
  .map(c => ({ casa: c, lugar: [c.lat, c.lon], aproximada: c.aproximada === true }));

// Lo que el mapa encuadra al abrir: las Casas a unos 20 km del Punto de referencia, y el punto. Una Casa que un Portal
// ubico en otro departamento se sigue viendo en el mapa, pero no aleja el encuadre de Montevideo.
export function encuadre(lugares, referencia) {
  if (!referencia) return lugares;
  const cerca = lugares.filter(([lat, lon]) => Math.abs(lat - referencia[0]) < 0.2 && Math.abs(lon - referencia[1]) < 0.25);
  return [...(cerca.length ? cerca : lugares), referencia];
}
