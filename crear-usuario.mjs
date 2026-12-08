// Crea o reemplaza un usuario del Catalogo: node crear-usuario.mjs [archivo de usuarios]
// Pide usuario, contrasena y la clave del repositorio, y guarda la clave cifrada con esa contrasena.
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cifrar, nombre, CONTRASENA_MIN } from "./catalogo.js";

const archivo = process.argv[2] || fileURLToPath(new URL("usuarios.json", import.meta.url));
let callado = false;  // con la terminal, lo que se escribe se repite en la salida: se calla mientras se tipea un secreto
const salida = new Writable({ write(trozo, _, listo) { if (!callado) process.stdout.write(trozo); listo(); } });
const lineas = createInterface({ input: process.stdin, output: salida, terminal: process.stdin.isTTY })[Symbol.asyncIterator]();

async function preguntar(pregunta, secreto = false) {
  process.stdout.write(pregunta);
  callado = secreto;
  const { value = "" } = await lineas.next();
  callado = false;
  if (secreto && process.stdin.isTTY) process.stdout.write("\n");
  return value;  // sin recortar: la pagina descifra con la contrasena tal cual se escribe
}

const usuario = nombre(await preguntar("Usuario: "));
const contrasena = await preguntar(`Contraseña (al menos ${CONTRASENA_MIN} caracteres): `, true);
if (!usuario || contrasena.length < CONTRASENA_MIN) {
  console.error(usuario ? `La contraseña tiene que tener al menos ${CONTRASENA_MIN} caracteres.` : "Falta el usuario.");
  process.exit(1);
}
const clave = (await preguntar("Clave del repositorio: ", true)).trim();
if (!clave) {
  console.error("Falta la clave.");
  process.exit(1);
}
const usuarios = JSON.parse(readFileSync(archivo, "utf8"));
usuarios[usuario] = await cifrar(clave, contrasena);
writeFileSync(archivo, JSON.stringify(usuarios, null, 2) + "\n");
console.log(`Listo: ${usuario} puede entrar. Subí ${archivo} al repositorio para que la página lo vea.`);
process.exit(0);
