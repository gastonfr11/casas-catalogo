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
      <div class="fila"><span class="precio">US$ ${numero(c.precio)}</span><span class="puntaje">Puntaje ${esc(c.puntos)}</span></div>
      <div class="barrio">${esc(c.barrio) || "Sin barrio"}</div>
      <div class="datos">${esc(datos)}</div>
      ${lugar ? `<div class="datos" title="Estado y distancia al Punto de referencia">${esc(lugar)}</div>` : ""}
      <div class="titulo">${esc(c.titulo)}</div>
      ${web(c.link) ? `<a class="ir" href="${web(c.link)}" target="_blank" rel="noopener">Ver en ${portalDe(c.link)}</a>` : ""}
      ${otras.length ? `<div class="tambien">También en: ${otras.map(l => `<a href="${web(l)}" target="_blank" rel="noopener">${portalDe(l)}</a>`).join(", ")}</div>` : ""}
    </div>
  </article>`;
}

function resumen(casas, ultima) {
  const cuando = new Date(ultima.hora * 1000).toLocaleString("es-UY", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const caidas = ultima.caidas || [], cortadas = (ultima.cortadas || []).filter(p => !caidas.includes(p));
  const alerta = (texto, portales) => portales.length ? ` · <span class="alerta">${texto} ${esc(portales.map(p => PORTALES[p] || p).join(", "))}</span>` : "";
  return `${casas.length} Casas · última búsqueda ${esc(cuando)}` + alerta("no respondió", caidas) + alerta("quedó incompleto", cortadas);
}

let vuelta = 0;  // cerrar la sesion mientras el Catalogo carga no la tiene que volver a abrir

async function mostrar(clave) {
  const esta = ++vuelta;
  pantalla({ estado: "Cargando el Catálogo…" });
  try {
    const { casas, ultima } = await leer(clave);
    if (esta !== vuelta) return;
    localStorage.setItem(SESION, clave);
    pantalla({ lista: casas.map(tarjeta).join(""), meta: resumen(casas, ultima) });
  } catch (e) {
    if (esta !== vuelta) return;
    if (e instanceof AccesoVencido) {
      localStorage.removeItem(SESION);
      pantalla({ ingreso: true });
      $("mensaje").textContent = e.message;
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
  $("mensaje").textContent = "";
  try {
    const r = await fetch("usuarios.json", { cache: "no-cache" });
    if (!r.ok) throw new Error("No se pudo leer la lista de usuarios. Probá de nuevo en un rato.");
    const usuarios = await r.json();
    await mostrar(await abrir(usuarios, $("usuario").value, $("contrasena").value));
    $("contrasena").value = "";
  } catch (error) {
    $("mensaje").textContent = error.message;
  } finally {
    $("entrar").disabled = false;
  }
});

$("salir").addEventListener("click", () => {
  vuelta++;
  localStorage.removeItem(SESION);
  pantalla({ ingreso: true });
});

const guardada = localStorage.getItem(SESION);
if (guardada) mostrar(guardada); else pantalla({ ingreso: true });
