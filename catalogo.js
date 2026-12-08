// La parte del Catalogo que no dibuja: abrir la clave del repositorio con usuario y contrasena, y leer
// del repositorio privado. La carga la pagina tal cual y la prueban las pruebas de Node.

// Cada usuario guarda la clave cifrada con su contrasena (ADR 0002): PBKDF2 con SHA-256 y AES-GCM, con WebCrypto
const ITERACIONES = 600000;  // la recomendacion de OWASP para PBKDF2-SHA256: frena a quien pruebe contrasenas contra la pagina publica
export const CONTRASENA_MIN = 16;

const texto = new TextEncoder();
const a64 = bytes => btoa(String.fromCharCode(...bytes));
const de64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function llave(contrasena, sal, iteraciones) {
  const base = await crypto.subtle.importKey("raw", texto.encode(contrasena), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: sal, iterations: iteraciones },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export const nombre = usuario => usuario.trim().toLowerCase();

// Lo que el archivo de usuarios guarda de un usuario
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

async function archivo(clave, ruta, pedir) {
  const r = await pedir(REPO + ruta, { headers: {
    Authorization: `Bearer ${clave}`, Accept: "application/vnd.github.raw+json", "X-GitHub-Api-Version": "2022-11-28" } });
  // 401: la clave vencio o se borro; 404: la clave ya no alcanza a este repositorio
  if (r.status === 401 || r.status === 404) throw new AccesoVencido();
  if (!r.ok) throw new Error(`GitHub respondió ${r.status} al pedir ${ruta}.`);
  return r.json();
}

// El Catalogo (las Casas, de mayor a menor Puntaje) y la ultima busqueda
export async function leer(clave, pedir = fetch) {
  const [catalogo, ultima] = await Promise.all([archivo(clave, "catalogo.json", pedir), archivo(clave, "ultima.json", pedir)]);
  return { casas: catalogo.casas.sort((a, b) => b.puntos - a.puntos), ultima };
}
