// Lo que se dibuja: ingreso, sesion guardada y una tarjeta por Casa. Los datos los trae catalogo.js.
import { abrir, leer, AccesoVencido } from "./catalogo.js";

const SESION = "casas-clave";
const $ = id => document.getElementById(id);
const PORTALES = { infocasas: "InfoCasas", gallito: "Gallito", century21: "Century 21", veocasas: "Veocasas", casasymas: "Casas y Más" };

const esc = v => String(v ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
// solo direcciones web: un dato que venga de un Portal no puede ejecutar nada en esta pagina, que guarda la clave
const web = u => /^https:\/\//.test(u || "") ? esc(u) : "";
const portalDe = link => { try { return PORTALES[new URL(link).hostname.replace(/^www\./, "").split(".")[0]] || "otro Portal"; } catch { return "otro Portal"; } };
const numero = n => Number(n).toLocaleString("es-UY");

function pantalla({ ingreso = false, estado = "", lista = "", meta = "" }) {
  $("ingreso").hidden = !ingreso;
  $("salir").hidden = ingreso;
  $("estado").hidden = !estado;
  $("estado").textContent = estado;
  $("lista").innerHTML = lista;
  $("meta").innerHTML = meta;
}

function tarjeta(c) {
  const datos = [c.dorm && `${c.dorm} dorm`, c.banos && `${c.banos} baños`, c.m2 && `${numero(c.m2)} m²`,
                 Number(c.terreno) > 0 && `terreno ${numero(c.terreno)} m²`].filter(Boolean).join(" · ");
  const lugar = [c.estado, c.km != null && `a ${numero(c.km)} km`].filter(Boolean).join(" · ");
  const otras = (c.tambien || "").split(" ").filter(web);
  return `<article class="casa">
    <div class="foto">${web(c.foto) && `<img src="${web(c.foto)}" alt="" loading="lazy" decoding="async">`}</div>
    <div class="cuerpo">
      <div class="fila"><span class="precio">US$ ${numero(c.precio)}</span><span class="puntaje" title="Puntaje">${esc(c.puntos)} pts</span></div>
      <div class="barrio">${esc(c.barrio) || "Sin barrio"}</div>
      <div class="datos">${esc(datos)}</div>
      ${lugar ? `<div class="datos" title="Estado y distancia al Punto de referencia">${esc(lugar)}</div>` : ""}
      <div class="titulo">${esc(c.titulo)}</div>
      <a class="ir" href="${web(c.link)}" target="_blank" rel="noopener">Ver en ${portalDe(c.link)}</a>
      ${otras.length ? `<div class="tambien">También en: ${otras.map(l => `<a href="${web(l)}" target="_blank" rel="noopener">${portalDe(l)}</a>`).join(", ")}</div>` : ""}
    </div>
  </article>`;
}

function resumen(casas, ultima) {
  const cuando = ultima.hora
    ? new Date(ultima.hora * 1000).toLocaleString("es-UY", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    : ultima.fecha;
  const caidas = (ultima.caidas || []).map(p => PORTALES[p] || p);
  return `${casas.length} Casas · última búsqueda ${esc(cuando)}`
    + (caidas.length ? ` · <span class="alerta">no respondió ${esc(caidas.join(", "))}</span>` : "");
}

async function mostrar(clave) {
  pantalla({ estado: "Cargando el Catálogo…" });
  try {
    const { casas, ultima } = await leer(clave);
    localStorage.setItem(SESION, clave);
    pantalla({ lista: casas.map(tarjeta).join(""), meta: resumen(casas, ultima) });
  } catch (e) {
    if (e instanceof AccesoVencido) {
      localStorage.removeItem(SESION);
      pantalla({ ingreso: true });
      $("aviso").textContent = e.message;
    } else {
      pantalla({ estado: `No se pudo leer el Catálogo (${e.message}). Probá recargar la página.` });
    }
  }
}

// una foto que no carga deja el recuadro neutro de fondo
document.addEventListener("error", e => { if (e.target.tagName === "IMG") e.target.remove(); }, true);

$("ingreso").addEventListener("submit", async e => {
  e.preventDefault();
  $("entrar").disabled = true;
  $("aviso").textContent = "";
  try {
    const usuarios = await (await fetch("usuarios.json", { cache: "no-cache" })).json();
    await mostrar(await abrir(usuarios, $("usuario").value, $("contrasena").value));
    $("contrasena").value = "";
  } catch (error) {
    $("aviso").textContent = error.message;
  } finally {
    $("entrar").disabled = false;
  }
});

$("salir").addEventListener("click", () => {
  localStorage.removeItem(SESION);
  pantalla({ ingreso: true });
});

const guardada = localStorage.getItem(SESION);
if (guardada) mostrar(guardada); else pantalla({ ingreso: true });
