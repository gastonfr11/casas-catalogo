import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { abrir, leer, marcar, vistas } from "./catalogo.js";

const CONTRASENA = "una frase bastante larga";

function archivoVacio() {
  const archivo = join(mkdtempSync(join(tmpdir(), "catalogo-")), "usuarios.json");
  writeFileSync(archivo, "{}");
  return archivo;
}

function crearUsuario(archivo, ...respuestas) {
  return execFileSync(process.execPath, [new URL("crear-usuario.mjs", import.meta.url).pathname, archivo],
    { input: respuestas.join("\n") + "\n", encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
}

test("un usuario creado por el comando entra y recupera la clave", async () => {
  const archivo = archivoVacio();
  crearUsuario(archivo, "Ana", CONTRASENA, "clave-de-prueba");
  const usuarios = JSON.parse(readFileSync(archivo, "utf8"));
  assert.ok(!JSON.stringify(usuarios).includes("clave-de-prueba"), "la clave no queda a la vista");
  const clave = await abrir(usuarios, "ana", CONTRASENA);
  assert.equal(clave, "clave-de-prueba");
  const { pedir } = github({ "catalogo.json": { casas: [] }, "ultima.json": { fecha: "2026-12-08" }, "marcas.json": {} }, 200, clave);
  assert.deepEqual(await leer(clave, pedir), { casas: [], ultima: { fecha: "2026-12-08" }, marcas: {} });
});

test("una contraseña equivocada o un usuario que no existe no entran", async () => {
  const archivo = archivoVacio();
  crearUsuario(archivo, "ana", CONTRASENA, "clave-de-prueba");
  const usuarios = JSON.parse(readFileSync(archivo, "utf8"));
  await assert.rejects(abrir(usuarios, "ana", CONTRASENA + "!"), { message: "usuario o contraseña incorrectos" });
  await assert.rejects(abrir(usuarios, "beto", CONTRASENA), { message: "usuario o contraseña incorrectos" });
  await assert.rejects(abrir(usuarios, "toString", CONTRASENA), { message: "usuario o contraseña incorrectos" });
});

test("el comando rechaza una contraseña de menos de 16 caracteres y no toca el archivo", () => {
  const archivo = archivoVacio();
  assert.throws(() => crearUsuario(archivo, "ana", "quince-letras-x", "clave-de-prueba"), /al menos 16 caracteres/);
  assert.equal(readFileSync(archivo, "utf8"), "{}");
});

// GitHub simulado: la API de contenidos con estos archivos, o el estado dado. Lee en crudo o con su sha (en base64),
// y guarda solo si el sha que llega es el de la version actual, como GitHub.
function github(archivos, estado = 200, valida = null) {
  const pedidos = [], versiones = {};
  const sha = ruta => `${ruta}@${versiones[ruta] || 0}`;
  const pedir = async (url, opciones) => {
    const ruta = url.split("/contents/")[1], metodo = opciones.method || "GET";
    pedidos.push({ url, metodo, clave: opciones.headers.Authorization, formato: opciones.headers.Accept });
    if (valida && opciones.headers.Authorization !== `Bearer ${valida}`) estado = 401;
    if (estado !== 200) return new Response('{"message":"Bad credentials"}', { status: estado });
    if (metodo === "PUT") {
      const cuerpo = JSON.parse(opciones.body);
      if (cuerpo.sha !== sha(ruta)) return new Response('{"message":"does not match"}', { status: 409 });
      archivos[ruta] = JSON.parse(Buffer.from(cuerpo.content, "base64").toString("utf8"));
      versiones[ruta] = (versiones[ruta] || 0) + 1;
      return new Response(JSON.stringify({ content: { sha: sha(ruta) } }), { status: 200 });
    }
    if (opciones.headers.Accept === "application/vnd.github.raw+json") return new Response(JSON.stringify(archivos[ruta]));
    const contenido = Buffer.from(JSON.stringify(archivos[ruta])).toString("base64");
    return new Response(JSON.stringify({ sha: sha(ruta), encoding: "base64", content: contenido }));
  };
  // otra persona guarda el archivo entre que la pagina lo lee y lo guarda
  const otraPersona = (ruta, cambio) => { cambio(archivos[ruta]); versiones[ruta] = (versiones[ruta] || 0) + 1; };
  return { pedir, pedidos, archivos, otraPersona };
}

test("con la clave se leen el Catálogo y la última búsqueda del repositorio privado, por Puntaje", async () => {
  const { pedir, pedidos } = github({
    "catalogo.json": { casas: [{ link: "t://baja", puntos: 3 }, { link: "t://alta", puntos: 9 }, { link: "t://media", puntos: 5 }] },
    "ultima.json": { fecha: "2026-12-08", caidas: ["casasymas"] },
    "marcas.json": { "t://alta": "favorita" },
  });
  const { casas, ultima, marcas } = await leer("clave-de-prueba", pedir);
  assert.deepEqual(casas.map(c => c.link), ["t://alta", "t://media", "t://baja"]);
  assert.deepEqual(ultima, { fecha: "2026-12-08", caidas: ["casasymas"] });
  assert.deepEqual(marcas, { "t://alta": "favorita" });
  assert.deepEqual(pedidos.map(p => p.url).sort(), [
    "https://api.github.com/repos/gastonfr11/casas/contents/catalogo.json",
    "https://api.github.com/repos/gastonfr11/casas/contents/marcas.json",
    "https://api.github.com/repos/gastonfr11/casas/contents/ultima.json"]);
  assert.ok(pedidos.every(p => p.clave === "Bearer clave-de-prueba"));
});

test("si GitHub rechaza la clave, el acceso venció", async () => {
  const { pedir } = github({}, 401);
  await assert.rejects(leer("clave-vencida", pedir), { name: "AccesoVencido" });
});

test("la contraseña se guarda tal cual, con los espacios que tenga", async () => {
  const archivo = archivoVacio();
  crearUsuario(archivo, "ana", ` ${CONTRASENA} `, "clave-de-prueba");
  assert.equal(await abrir(JSON.parse(readFileSync(archivo, "utf8")), "ana", ` ${CONTRASENA} `), "clave-de-prueba");
});

// Marcas: {link de una Publicacion: "favorita" | "descartada"}. Una marca en cualquier Publicacion vale para la Casa entera.
const casa = (link, otros = {}) => ({ link, tambien: "", desde: "2026-12-01", disponible: true, puntos: 5, ...otros });

test("las cuatro vistas combinan el Catálogo con las marcas leídas", () => {
  const casas = [
    casa("t://sin-marca"),
    casa("t://nueva", { desde: "2026-12-08" }),
    casa("t://fav-por-otro-portal", { tambien: "t://gallito t://veocasas" }),
    casa("t://descartada-nueva", { desde: "2026-12-08" }),
    casa("t://fav-ya-no-publicada", { disponible: false }),
    casa("t://las-dos", { tambien: "t://otra" }),
  ];
  const marcas = { "t://veocasas": "favorita", "t://descartada-nueva": "descartada", "t://fav-ya-no-publicada": "favorita",
                   "t://las-dos": "descartada", "t://otra": "favorita" };
  const v = vistas(casas, marcas, "2026-12-08");
  const links = vista => v[vista].map(c => c.link);
  assert.deepEqual(links("sin-revisar"), ["t://sin-marca", "t://nueva"]);
  assert.deepEqual(links("favoritas"), ["t://fav-por-otro-portal", "t://fav-ya-no-publicada", "t://las-dos"]);
  assert.deepEqual(links("nuevas"), ["t://nueva"]);
  assert.deepEqual(links("descartadas"), ["t://descartada-nueva"]);
});

test("marcar guarda la marca en el repositorio privado y quitarla la borra de todas las Publicaciones de la Casa", async () => {
  const { pedir, archivos } = github({ "marcas.json": { "t://gallito": "favorita" } });
  const unida = casa("t://infocasas", { tambien: "t://gallito" });
  assert.deepEqual(await marcar("clave", unida, "descartada", pedir), { "t://infocasas": "descartada" });
  assert.deepEqual(archivos["marcas.json"], { "t://infocasas": "descartada" });
  assert.deepEqual(await marcar("clave", unida, null, pedir), {});
  assert.deepEqual(archivos["marcas.json"], {});
});

test("si otra persona marcó mientras tanto, se vuelve a leer, se aplica de nuevo y no se pierde su marca", async () => {
  const gh = github({ "marcas.json": {} });
  let primera = true;
  const pedir = async (url, opciones) => {
    if (opciones.method === "PUT" && primera) {
      primera = false;
      gh.otraPersona("marcas.json", m => { m["t://de-otra-persona"] = "descartada"; });
    }
    return gh.pedir(url, opciones);
  };
  await marcar("clave", casa("t://mia"), "favorita", pedir);
  assert.deepEqual(gh.archivos["marcas.json"], { "t://de-otra-persona": "descartada", "t://mia": "favorita" });
  assert.deepEqual(gh.pedidos.filter(p => p.metodo === "PUT").length, 2);
});

test("si GitHub no guarda la marca, marcar falla para que el botón vuelva a como estaba", async () => {
  const { pedir } = github({ "marcas.json": {} }, 500);
  await assert.rejects(marcar("clave", casa("t://mia"), "favorita", pedir), /GitHub respondió 500/);
});
