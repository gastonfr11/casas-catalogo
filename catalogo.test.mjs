import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { abrir, leer } from "./catalogo.js";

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
  const { pedir } = github({ "catalogo.json": { casas: [] }, "ultima.json": { fecha: "2026-12-08" } }, 200, clave);
  assert.deepEqual(await leer(clave, pedir), { casas: [], ultima: { fecha: "2026-12-08" } });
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

// GitHub simulado: responde la API de contenidos con estos archivos, o con el estado dado
function github(archivos, estado = 200, valida = null) {
  const pedidos = [];
  const pedir = async (url, opciones) => {
    pedidos.push({ url, clave: opciones.headers.Authorization, formato: opciones.headers.Accept });
    if (valida && opciones.headers.Authorization !== `Bearer ${valida}`) estado = 401;
    const archivo = archivos[url.split("/contents/")[1]];
    return new Response(estado === 200 ? JSON.stringify(archivo) : '{"message":"Bad credentials"}', { status: estado });
  };
  return { pedir, pedidos };
}

test("con la clave se leen el Catálogo y la última búsqueda del repositorio privado, por Puntaje", async () => {
  const { pedir, pedidos } = github({
    "catalogo.json": { casas: [{ link: "t://baja", puntos: 3 }, { link: "t://alta", puntos: 9 }, { link: "t://media", puntos: 5 }] },
    "ultima.json": { fecha: "2026-12-08", caidas: ["casasymas"] },
  });
  const { casas, ultima } = await leer("clave-de-prueba", pedir);
  assert.deepEqual(casas.map(c => c.link), ["t://alta", "t://media", "t://baja"]);
  assert.deepEqual(ultima, { fecha: "2026-12-08", caidas: ["casasymas"] });
  assert.deepEqual(pedidos.map(p => p.url).sort(), [
    "https://api.github.com/repos/gastonfr11/casas/contents/catalogo.json",
    "https://api.github.com/repos/gastonfr11/casas/contents/ultima.json"]);
  assert.ok(pedidos.every(p => p.clave === "Bearer clave-de-prueba" && p.formato === "application/vnd.github.raw+json"));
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
