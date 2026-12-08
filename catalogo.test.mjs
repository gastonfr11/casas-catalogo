import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { abrir, leer, marcar, vistas, FILTROS, enMapa, encuadre, posiblesRepetidas, decidirRepetida } from "./catalogo.js";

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
  const { pedir } = github({ "catalogo.json": { casas: [] }, "ultima.json": { fecha: "2026-12-08" }, "marcas.json": {},
                             "repetidas.json": { misma: [], distintas: [] } }, 200, clave);
  assert.deepEqual(await leer(clave, pedir),
    { casas: [], posibles: [], ultima: { fecha: "2026-12-08" }, marcas: {}, repetidas: { misma: [], distintas: [] } });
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

test("con la clave se leen el Catálogo, la última búsqueda y las marcas del repositorio privado", async () => {
  const { pedir, pedidos } = github({
    "catalogo.json": { casas: [{ link: "t://baja", puntos: 3 }, { link: "t://alta", puntos: 9 }, { link: "t://media", puntos: 5 }],
                       posibles: [["t://baja", "t://media"]] },
    "ultima.json": { fecha: "2026-12-08", caidas: ["casasymas"] },
    "marcas.json": { "t://alta": "favorita" },
    "repetidas.json": { misma: [["t://a", "t://b"]], distintas: [] },
  });
  const { casas, posibles, ultima, marcas, repetidas } = await leer("clave-de-prueba", pedir);
  assert.deepEqual(posibles, [["t://baja", "t://media"]]);
  assert.deepEqual(repetidas, { misma: [["t://a", "t://b"]], distintas: [] });
  assert.deepEqual(casas.map(c => c.link), ["t://baja", "t://alta", "t://media"]);
  assert.deepEqual(ultima, { fecha: "2026-12-08", caidas: ["casasymas"] });
  assert.deepEqual(marcas, { "t://alta": "favorita" });
  assert.deepEqual(pedidos.map(p => p.url).sort(), [
    "https://api.github.com/repos/gastonfr11/casas/contents/catalogo.json",
    "https://api.github.com/repos/gastonfr11/casas/contents/marcas.json",
    "https://api.github.com/repos/gastonfr11/casas/contents/repetidas.json",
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

// Filtros y orden: se aplican antes de repartir en vistas, asi la cantidad de cada vista refleja los filtros puestos
const casaConDatos = (link, otros) => casa(link, { fuente: "InfoCasas", barrio: "Prado", precio: 200000, dorm: 3, banos: 2, km: 2,
  m2: 120, titulo: "Casa", patio: false, barbacoa: false, jardin: false, luminoso: false, ...otros });

test("cada filtro deja solo las Casas que lo cumplen, y la cantidad de cada vista los refleja", () => {
  const casas = [
    casaConDatos("https://www.infocasas.com.uy/a", { barrio: "Unión", titulo: "Casa con fondo", patio: true }),
    casaConDatos("https://www.gallito.com.uy/b", { precio: 300000, dorm: 4, banos: 3, km: 6, barbacoa: true, sin_confirmar: ["garage"] }),
    casaConDatos("https://www.veocasas.com/c", { barrio: "Union", km: null, tambien: "https://www.gallito.com.uy/c2", desde: "2026-12-08" }),
    casaConDatos("https://www.infocasas.com.uy/d", { disponible: false }),
  ];
  const marcas = { "https://www.infocasas.com.uy/d": "favorita" };
  const links = filtros => Object.fromEntries(Object.entries(vistas(casas, marcas, "2026-12-08", { ...FILTROS, ...filtros }))
    .map(([v, cs]) => [v, cs.map(c => c.link.split("/").pop())]));
  assert.deepEqual(links({}), { "sin-revisar": ["a", "b", "c"], favoritas: ["d"], nuevas: ["c"], descartadas: [] });
  assert.deepEqual(links({ texto: "FONDO" })["sin-revisar"], ["a"]);
  assert.deepEqual(links({ texto: "union" })["sin-revisar"], ["a", "c"]);  // sin tildes ni mayusculas
  assert.deepEqual(links({ barrio: "Unión" })["sin-revisar"], ["a", "c"]);  // "Union" de otro Portal es el mismo barrio
  assert.deepEqual(links({ precioMax: 250000 })["sin-revisar"], ["a", "c"]);
  assert.deepEqual(links({ kmMax: 5 })["sin-revisar"], ["a"]);  // sin distancia conocida no pasa un tope de distancia
  assert.deepEqual(links({ dormMin: 4 })["sin-revisar"], ["b"]);
  assert.deepEqual(links({ banosMin: 3 })["sin-revisar"], ["b"]);
  assert.deepEqual(links({ portal: "Gallito" })["sin-revisar"], ["b", "c"]);  // c tambien esta publicada en Gallito
  assert.deepEqual(links({ extras: ["patio"] })["sin-revisar"], ["a"]);
  assert.deepEqual(links({ soloPublicadas: true }).favoritas, []);
  assert.deepEqual(links({ soloConfirmadas: true })["sin-revisar"], ["a", "c"]);  // b tiene el garage Sin confirmar
  assert.deepEqual(links({ portal: "Gallito" }), { "sin-revisar": ["b", "c"], favoritas: [], nuevas: ["c"], descartadas: [] });
});

test("el enlace de Telegram pone esa Casa primera en su vista, aunque los filtros la escondan", () => {
  const casas = [casaConDatos("t://a"), casaConDatos("t://cara", { precio: 300000, tambien: "t://cara-en-gallito" }), casaConDatos("t://fav")];
  const marcas = { "t://fav": "favorita" };
  const filtros = { ...FILTROS, precioMax: 250000 };
  const enVistas = v => Object.fromEntries(["sin-revisar", "favoritas"].map(k => [k, v[k].map(c => c.link)]));
  let v = vistas(casas, marcas, "2026-12-08", filtros, "t://cara");
  assert.equal(v.primera, "sin-revisar");
  assert.deepEqual(enVistas(v), { "sin-revisar": ["t://cara", "t://a"], favoritas: ["t://fav"] });
  v = vistas(casas, marcas, "2026-12-08", filtros, "t://cara-en-gallito");  // tambien por el link de otro Portal de esa Casa
  assert.equal(v["sin-revisar"][0].link, "t://cara");
  v = vistas(casas, marcas, "2026-12-08", filtros, "t://fav");
  assert.equal(v.primera, "favoritas");
  assert.deepEqual(enVistas(v), { "sin-revisar": ["t://a"], favoritas: ["t://fav"] });
  v = vistas(casas, marcas, "2026-12-08", filtros, "t://ya-no-esta");  // una Casa que salio del Catalogo: todo como siempre
  assert.equal(v.primera, undefined);
  assert.deepEqual(enVistas(v), { "sin-revisar": ["t://a"], favoritas: ["t://fav"] });
});

test("se ordena por Puntaje, precio, distancia, tamaño o más recientes", () => {
  const casas = [
    casaConDatos("a", { puntos: 5, precio: 250000, km: 3, m2: "90", desde: "2026-12-01" }),
    casaConDatos("b", { puntos: 9, precio: 280000, km: null, m2: null, desde: "2026-12-08" }),
    casaConDatos("c", { puntos: 5, precio: 150000, km: 1, m2: 200, desde: "2026-11-20" }),
  ];
  const orden = o => vistas(casas, {}, "", { ...FILTROS, orden: o })["sin-revisar"].map(c => c.link);
  assert.deepEqual(orden("puntaje"), ["b", "c", "a"]);  // a igual Puntaje, la mas cerca primero
  assert.deepEqual(orden("precio"), ["c", "a", "b"]);
  assert.deepEqual(orden("-precio"), ["b", "a", "c"]);
  assert.deepEqual(orden("km"), ["c", "a", "b"]);  // sin distancia conocida, al final
  assert.deepEqual(orden("-m2"), ["c", "a", "b"]);
  assert.deepEqual(orden("recientes"), ["b", "a", "c"]);
});

test("en el mapa van las Casas con ubicación, marcando cuáles tienen Ubicación aproximada", () => {
  const casas = [casa("exacta", { lat: -34.91, lon: -56.13, aproximada: false }),
                 casa("sin-ubicacion", { lat: null, lon: null }),
                 casa("de-antes", {}),  // de antes de guardar la ubicacion
                 casa("aproximada", { lat: -34.85, lon: -56.22, aproximada: true })];
  assert.deepEqual(enMapa(casas).map(({ casa, lugar, aproximada }) => [casa.link, lugar, aproximada]),
    [["exacta", [-34.91, -56.13], false], ["aproximada", [-34.85, -56.22], true]]);
});

test("el mapa encuadra las Casas cerca del Punto de referencia, sin las que un Portal ubicó lejos", () => {
  const referencia = [-34.906, -56.199];  // inventado: la plaza Independencia
  const pocitos = [-34.915, -56.15], carrasco = [-34.885, -56.06], nuevaHelvecia = [-34.30, -57.23];
  assert.deepEqual(encuadre([pocitos, nuevaHelvecia, carrasco], referencia), [pocitos, carrasco, referencia]);
  assert.deepEqual(encuadre([nuevaHelvecia], referencia), [nuevaHelvecia, referencia]);  // si todas quedan lejos, se ven igual
  assert.deepEqual(encuadre([pocitos, nuevaHelvecia], null), [pocitos, nuevaHelvecia]);  // sin Punto de referencia, todas
});

// Posibles repetidas: grupos de Casas que la busqueda no unio sola. El Grupo decide "es la misma" o "son distintas"
// en repetidas.json ({misma: [grupos de links], distintas: [grupos de links]}), que escribe solo esta pagina.
test("la vista de Posibles repetidas muestra los grupos sin decidir, con sus Casas", () => {
  const casas = [casa("t://a"), casa("t://b"), casa("t://c"), casa("t://d"), casa("t://e"), casa("t://f")];
  const repetidas = { misma: [["t://c", "t://d"]], distintas: [["t://f", "t://e"]] };
  const grupos = posiblesRepetidas([["t://a", "t://b"], ["t://c", "t://d"], ["t://e", "t://f"], ["t://a", "t://ya-no-esta"]], casas, repetidas);
  assert.deepEqual(grupos.map(g => g.map(c => c.link)), [["t://a", "t://b"]]);  // decididos o con una sola Casa: afuera
  assert.deepEqual(posiblesRepetidas(undefined, casas, repetidas), []);  // un Catalogo de antes de este dato
});

test("decidir una Posible repetida la guarda y conserva lo que otra persona decidió mientras tanto", async () => {
  const gh = github({ "repetidas.json": { misma: [["t://viejo", "t://viejo-2"]], distintas: [] } });
  let primera = true;
  const pedir = async (url, opciones) => {
    if (opciones.method === "PUT" && primera) {
      primera = false;
      gh.otraPersona("repetidas.json", r => { r.distintas.push(["t://x", "t://y"]); });
    }
    return gh.pedir(url, opciones);
  };
  await decidirRepetida("clave", ["t://a", "t://b"], "misma", pedir);
  await decidirRepetida("clave", ["t://c", "t://d"], "distintas", gh.pedir);
  assert.deepEqual(gh.archivos["repetidas.json"], {
    misma: [["t://viejo", "t://viejo-2"], ["t://a", "t://b"]], distintas: [["t://x", "t://y"], ["t://c", "t://d"]] });
  assert.equal(gh.pedidos.filter(p => p.metodo === "PUT").length, 3);
});

test("la última decisión sobre unas Publicaciones reemplaza a la contraria, así la búsqueda la puede aplicar", async () => {
  const gh = github({ "repetidas.json": { misma: [], distintas: [["t://a", "t://b"], ["t://x", "t://y"]] } });
  await decidirRepetida("clave", ["t://a", "t://b"], "misma", gh.pedir);
  assert.deepEqual(gh.archivos["repetidas.json"], { misma: [["t://a", "t://b"]], distintas: [["t://x", "t://y"]] });
  await decidirRepetida("clave", ["t://b", "t://a"], "distintas", gh.pedir);
  assert.deepEqual(gh.archivos["repetidas.json"], { misma: [], distintas: [["t://x", "t://y"], ["t://b", "t://a"]] });
});
