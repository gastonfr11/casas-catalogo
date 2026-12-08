// Lo que se dibuja: ingreso, sesion guardada, las vistas, el panel de filtros y una tarjeta por Casa con sus botones
// para marcarla. Los datos, las marcas, los filtros y las vistas los resuelve catalogo.js.
import { abrir, leer, marcar, aplicar, marcaDe, vistas, posiblesRepetidas, decidirRepetida, aplicarDecision, enMapa, encuadre, AccesoVencido, PORTALES, portalDe, FILTROS, comparable } from "./catalogo.js";

const SESION = "casas-clave", GUARDADOS = "casas-filtros";
const $ = id => document.getElementById(id);

const esc = v => String(v ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
// solo direcciones web: un dato que venga de un Portal no puede ejecutar nada en esta pagina, que guarda la clave
const web = u => /^https:\/\//.test(u || "") ? esc(u) : "";
const numero = n => Number(n).toLocaleString("es-UY");
const VISTAS = [["sin-revisar", "Sin revisar"], ["favoritas", "Favoritas"], ["nuevas", "Nuevas"], ["descartadas", "Descartadas"],
                ["posibles", "Posibles repetidas"]];

let datos = null, clave = null, actual = "sin-revisar", filtros = guardados();
let linkPrimera = null;  // el link del enlace de Telegram (#casa=...): esa Casa va primera hasta volver a cargar
const guardando = new Set();  // links de las Casas cuya marca se esta guardando

function pantalla({ ingreso = false, estado = "", meta = "" }) {
  $("ingreso").hidden = !ingreso;
  $("salir").hidden = ingreso;
  $("estado").hidden = !estado;
  $("estado").textContent = estado;
  $("barra").hidden = true;
  $("contenido").hidden = true;
  $("lista").innerHTML = "";
  $("meta").innerHTML = meta;
}

function dibujar() {
  const v = vistas(datos.casas, datos.marcas, datos.ultima.fecha, filtros, linkPrimera);
  const posibles = posiblesRepetidas(datos.posibles, datos.casas, datos.repetidas);  // sin filtros: son pocas y hay que decidirlas todas
  v.posibles = posibles.flat();
  const puestos = Object.keys(FILTROS).filter(k => k !== "orden" && JSON.stringify(filtros[k]) !== JSON.stringify(FILTROS[k])).length;
  $("barra").hidden = false;
  $("vistas").innerHTML = VISTAS.map(([id, nombre]) =>
    `<button data-vista="${id}" aria-pressed="${id === actual}">${nombre} <span>${id === "posibles" ? posibles.length : v[id].length}</span></button>`).join("");
  $("abrir-filtros").textContent = puestos ? `Filtros · ${puestos}` : "Filtros";
  $("contenido").hidden = false;
  $("lista").innerHTML = actual === "posibles"
    ? posibles.map(posibleRepetida).join("") || `<p class="vacia">No hay Posibles repetidas para decidir.</p>`
    : v[actual].map(c => tarjeta(c, marcaDe(c, datos.marcas))).join("")
      || `<p class="vacia">${puestos ? "No hay Casas con estos filtros." : "No hay Casas en esta vista."}</p>`;
  dibujarMapa(v[actual]);
}

// Mapa con Leaflet y OpenStreetMap. Leaflet se pide recien al dibujar la lista: si el CDN no responde, nada lo espera
// y queda la lista sola. La huella (integrity) hace que el navegador no ejecute otro archivo que este.
let mapa = null, capa = null, abiertaEnMapa = null, ajustarMapa = true, lugares = [], leaflet = null;
const color = variable => getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
const LEAFLET = "https://unpkg.com/leaflet@1.9.4/dist/";

function cargarLeaflet() {
  leaflet ??= new Promise((listo, fallo) => {
    document.head.append(
      Object.assign(document.createElement("link"), { rel: "stylesheet", href: LEAFLET + "leaflet.css", crossOrigin: "",
        integrity: "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" }),
      Object.assign(document.createElement("script"), { src: LEAFLET + "leaflet.js", crossOrigin: "", onload: listo, onerror: fallo,
        integrity: "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" }));
  });
  return leaflet;
}

function crearMapa() {
  // arranca en el Punto de referencia de los datos; el encuadre de las Casas viene despues
  mapa = L.map("mapa").setView(datos.ultima.referencia || [-34.906, -56.199], 12);
  // OpenStreetMap pide saber desde que pagina se piden los mapas: solo se manda el dominio
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, referrerPolicy: "strict-origin-when-cross-origin",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(mapa);
  capa = L.layerGroup().addTo(mapa);
  const leyenda = L.control({ position: "bottomleft" });
  leyenda.onAdd = () => Object.assign(L.DomUtil.create("div", "leyenda"), { innerHTML:
    '<i class="exacta"></i>Ubicación exacta<br><i class="aproximada"></i>Ubicación aproximada<br><i class="referencia"></i>Punto de referencia' });
  leyenda.addTo(mapa);
}

function dibujarMapa(casas) {
  const sinLeaflet = typeof L === "undefined";
  $("contenido").classList.toggle("sin-mapa", sinLeaflet);
  $("cambiar-modo").hidden = sinLeaflet;
  if (sinLeaflet) {
    const esta = vuelta;
    cargarLeaflet().then(() => { if (esta === vuelta) dibujar(); }, () => {});
    return;
  }
  if (!mapa) crearMapa();
  mapa.invalidateSize();  // el mapa pudo haber estado oculto
  const reabrir = abiertaEnMapa;  // al marcar desde el mapa, la tarjeta sigue abierta
  capa.clearLayers();
  const acento = color("--accent"), fondo = color("--card");
  lugares = [];
  for (const { casa, lugar, aproximada } of enMapa(casas)) {
    const marcador = L.circleMarker(lugar, aproximada
      ? { radius: 7, color: acento, weight: 2, dashArray: "3 3", fillColor: acento, fillOpacity: 0.15 }
      : { radius: 7, color: fondo, weight: 2, fillColor: acento, fillOpacity: 0.95 })
      .bindPopup(() => tarjeta(casa, marcaDe(casa, datos.marcas)), { className: "popup-casa", minWidth: 260, maxWidth: 260 })
      .on("popupopen", () => { abiertaEnMapa = casa.link; })
      .on("popupclose", () => { if (abiertaEnMapa === casa.link) abiertaEnMapa = null; })
      .addTo(capa);
    lugares.push(lugar);
    if (casa.link === reabrir) marcador.openPopup();
  }
  const referencia = datos.ultima.referencia;
  if (referencia) {
    L.circleMarker(referencia, { radius: 9, color: fondo, weight: 3, fillColor: color("--alerta"), fillOpacity: 1 })
      .bindTooltip("Punto de referencia").addTo(capa);
  }
  lugares = encuadre(lugares, referencia);
  ajustar();
}

// Encuadra las Casas al abrir, al cambiar de vista o de filtros; no al marcar. Un mapa oculto se encuadra al mostrarse.
function ajustar() {
  if (!ajustarMapa || !mapa.getSize().x) return;
  ajustarMapa = false;
  if (lugares.length) mapa.fitBounds(lugares, { padding: [24, 24], maxZoom: 15 });
}

// Los filtros quedan guardados en el dispositivo. El orden no: el Catalogo siempre abre por Puntaje.
function guardados() {
  try {
    const f = { ...FILTROS, ...JSON.parse(localStorage.getItem(GUARDADOS)), orden: FILTROS.orden };
    return Array.isArray(f.extras) ? f : { ...FILTROS };
  } catch {
    return { ...FILTROS };
  }
}

function desdeFormulario() {
  const f = new FormData($("filtros"));
  const leerNumero = k => f.get(k) === "" ? null : Number(f.get(k));
  return { texto: f.get("texto").trim(), barrio: f.get("barrio") ?? "", portal: f.get("portal") ?? "", precioMax: leerNumero("precioMax"),
           kmMax: leerNumero("kmMax"), dormMin: leerNumero("dormMin"), banosMin: leerNumero("banosMin"), extras: f.getAll("extras"),
           soloPublicadas: f.has("soloPublicadas"), soloConfirmadas: f.has("soloConfirmadas"), orden: f.get("orden") };
}

// Pone los filtros en el panel. El barrio se busca sin tildes: la lista lo escribe como lo trajo la primera Casa,
// y un barrio que ya no esta queda en "Todos".
function alFormulario(f) {
  const e = $("filtros").elements;
  for (const k of ["texto", "portal", "precioMax", "kmMax", "dormMin", "banosMin", "orden"]) e[k].value = f[k] ?? "";
  e.barrio.value = [...e.barrio.options].find(o => o.value && comparable(o.value) === comparable(f.barrio))?.value ?? "";
  for (const x of e.extras) x.checked = f.extras.includes(x.value);
  e.soloPublicadas.checked = f.soloPublicadas;
  e.soloConfirmadas.checked = f.soloConfirmadas;
  if (!e.orden.value) e.orden.value = FILTROS.orden;
}

function cambiarFiltros() {
  filtros = desdeFormulario();
  ajustarMapa = true;
  try { localStorage.setItem(GUARDADOS, JSON.stringify(filtros)); } catch {}  // sin lugar para guardar, igual filtra
  dibujar();
}

function tarjeta(c, marca) {
  const medidas = [c.dorm && `${c.dorm} dorm`, c.banos && `${c.banos} baños`, c.m2 && `${numero(c.m2)} m²`,
                 Number(c.terreno) > 0 && `terreno ${numero(c.terreno)} m²`].filter(Boolean).join(" · ");
  const lugar = [c.estado, c.km != null && `a ${numero(c.km)} km`].filter(Boolean).join(" · ");
  const otras = (c.tambien || "").split(" ").filter(web);
  const ocupado = guardando.has(c.link) ? " disabled" : "";
  return `<article class="casa" data-link="${esc(c.link)}">
    <div class="foto">${web(c.foto) && `<img src="${web(c.foto)}" alt="" loading="lazy" decoding="async">`}</div>
    <div class="cuerpo">
      <div class="fila"><span class="precio">US$ ${numero(c.precio)}</span><span class="puntaje">Puntaje ${esc(c.puntos)}</span></div>
      ${c.baja ? `<div class="baja">Bajó US$ ${numero(c.baja.antes - c.precio)} · antes US$ ${numero(c.baja.antes)}, el ${Number(c.baja.fecha.slice(8))}/${Number(c.baja.fecha.slice(5, 7))}</div>` : ""}
      ${c.disponible === false ? `<div class="no-publicada">Dejó de publicarse</div>` : ""}
      ${(c.sin_confirmar || []).map(n => `<span class="sin-confirmar" title="Ningún Portal lo informa: hay que preguntarlo">${esc(n)} sin confirmar</span>`).join(" ")}
      <div class="barrio">${esc(c.barrio) || "Sin barrio"}</div>
      <div class="datos">${esc(medidas)}</div>
      ${lugar ? `<div class="datos" title="Estado y distancia al Punto de referencia">${esc(lugar)}</div>` : ""}
      <div class="titulo">${esc(c.titulo)}</div>
      ${motivos(c.motivos)}
      ${web(c.link) ? `<a class="ir" href="${web(c.link)}" target="_blank" rel="noopener">Ver en ${portalDe(c.link)}</a>` : ""}
      ${otras.length ? `<div class="tambien">También en: ${otras.map(l => `<a href="${web(l)}" target="_blank" rel="noopener">${portalDe(l)}</a>`).join(", ")}</div>` : ""}
      <div class="marcar">
        <button data-marca="favorita" aria-pressed="${marca === "favorita"}"${ocupado}>${marca === "favorita" ? "★ Favorita" : "☆ Favorita"}</button>
        <button data-marca="descartada" aria-pressed="${marca === "descartada"}"${ocupado}>${marca === "descartada" ? "Deshacer descarte" : "Descartar"}</button>
      </div>
    </div>
  </article>`;
}

// Una Posible repetida: sus Casas lado a lado y la decision del Grupo
function posibleRepetida(casas) {
  return `<section class="posible" data-links="${esc(casas.map(c => c.link).join(" "))}">
    <h2>¿Es la misma Casa?</h2>
    <div class="lado-a-lado">${casas.map(c => tarjeta(c, marcaDe(c, datos.marcas))).join("")}</div>
    <div class="decidir"><button data-decision="misma">Es la misma</button><button data-decision="distintas">Son distintas</button></div>
  </section>`;
}

// Lo que mas sumo y lo que mas resto al Puntaje, en palabras
function motivos(m) {
  const linea = (signo, lista) => lista?.length ? `<div><b>${signo}</b> ${esc(lista.join(", "))}</div>` : "";
  const texto = m ? linea("Suma:", m.suman) + linea("Resta:", m.restan) : "";
  return texto && `<div class="motivos" title="Por qué tiene este Puntaje">${texto}</div>`;
}

function resumen(ultima) {
  const cuando = new Date(ultima.hora * 1000).toLocaleString("es-UY", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const caidas = ultima.caidas || [], cortadas = (ultima.cortadas || []).filter(p => !caidas.includes(p));
  const alerta = (texto, portales) => portales.length ? ` · <span class="alerta">${texto} ${esc(portales.map(p => PORTALES[p] || p).join(", "))}</span>` : "";
  return `Última búsqueda ${esc(cuando)}` + alerta("no respondió", caidas) + alerta("quedó incompleto", cortadas);
}

let vuelta = 0;  // cerrar la sesion mientras el Catalogo carga o una marca se guarda no la tiene que volver a abrir

function salir() {
  vuelta++;
  localStorage.removeItem(SESION);
  pantalla({ ingreso: true });
}

function vencido(error) {
  salir();
  $("mensaje").textContent = error.message;
}

let ocultar;
function avisar(texto) {
  $("aviso").textContent = texto;
  $("aviso").hidden = false;
  clearTimeout(ocultar);
  ocultar = setTimeout(() => { $("aviso").hidden = true; }, 8000);
}

async function mostrar(abierta) {
  const esta = ++vuelta;
  pantalla({ estado: "Cargando el Catálogo…" });
  try {
    datos = await leer(abierta);
    if (esta !== vuelta) return;
    clave = abierta;
    localStorage.setItem(SESION, clave);
    // se lee aca y no al abrir la pagina: quien no tenia la sesion abierta entra y llega igual a esa Casa
    linkPrimera = new URLSearchParams(location.hash.slice(1)).get("casa");
    // se usa una vez: al recargar, o al salir y volver a entrar, el Catalogo vuelve a abrir como siempre
    if (linkPrimera) history.replaceState(null, "", location.pathname + location.search);
    const barrios = new Map();
    for (const c of datos.casas) if (c.barrio && !barrios.has(comparable(c.barrio))) barrios.set(comparable(c.barrio), c.barrio);
    $("filtros").elements.barrio.innerHTML = `<option value="">Todos</option>`
      + [...barrios.values()].sort((a, b) => a.localeCompare(b, "es")).map(b => `<option>${esc(b)}</option>`).join("");
    alFormulario(filtros);
    filtros = desdeFormulario();
    actual = vistas(datos.casas, datos.marcas, datos.ultima.fecha, filtros, linkPrimera).primera || "sin-revisar";
    if (linkPrimera && $("contenido").dataset.modo === "mapa") $("cambiar-modo").click();  // la Casa se ve primera en la lista
    ajustarMapa = true;
    pantalla({ meta: resumen(datos.ultima) });
    dibujar();
  } catch (e) {
    if (esta !== vuelta) return;
    if (e instanceof AccesoVencido) {
      vencido(e);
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

$("salir").addEventListener("click", salir);

$("filtros").elements.portal.innerHTML = `<option value="">Todos</option>`
  + Object.values(PORTALES).map(p => `<option>${p}</option>`).join("");
$("filtros").addEventListener("input", cambiarFiltros);
$("filtros").addEventListener("submit", e => e.preventDefault());
$("limpiar").addEventListener("click", () => {
  alFormulario({ ...FILTROS, orden: filtros.orden });
  cambiarFiltros();
});
$("abrir-filtros").addEventListener("click", () => {
  $("filtros").hidden = !$("filtros").hidden;
  $("abrir-filtros").setAttribute("aria-expanded", !$("filtros").hidden);
});

$("vistas").addEventListener("click", e => {
  const boton = e.target.closest("[data-vista]");
  if (!boton) return;
  actual = boton.dataset.vista;
  ajustarMapa = true;
  dibujar();
});

$("cambiar-modo").addEventListener("click", () => {
  const verMapa = $("contenido").dataset.modo === "lista";
  $("contenido").dataset.modo = verMapa ? "mapa" : "lista";
  $("cambiar-modo").textContent = verMapa ? "Ver lista" : "Ver mapa";
  if (verMapa) {
    mapa.invalidateSize();
    ajustar();
  }
});

// La marca se ve enseguida; si no se pudo guardar, la Casa vuelve a como estaba y aparece un aviso.
// Escucha en todo el documento: los botones estan en la lista y en la tarjeta que abre el mapa.
document.addEventListener("click", async e => {
  const boton = e.target.closest("[data-marca]");
  if (!boton) return;
  const casa = datos.casas.find(c => c.link === boton.closest(".casa").dataset.link);
  const antes = marcaDe(casa, datos.marcas), nueva = antes === boton.dataset.marca ? null : boton.dataset.marca;
  const esta = vuelta, abiertaAntes = abiertaEnMapa === casa.link;
  guardando.add(casa.link);
  aplicar(datos.marcas, casa, nueva);
  dibujar();
  try {
    await marcar(clave, casa, nueva);
  } catch (error) {
    if (esta !== vuelta) return;
    if (error instanceof AccesoVencido) return vencido(error);
    aplicar(datos.marcas, casa, antes);
    if (abiertaAntes) abiertaEnMapa = casa.link;  // vuelve a la vista: su tarjeta del mapa se abre de nuevo
    avisar(`No se pudo guardar la marca: ${error.message} Probá de nuevo.`);
  } finally {
    guardando.delete(casa.link);
    if (esta === vuelta) dibujar();
  }
});

// La decision sobre una Posible repetida: sale de la vista enseguida; si no se pudo guardar, vuelve y se explica por que.
document.addEventListener("click", async e => {
  const boton = e.target.closest("[data-decision]");
  if (!boton) return;
  const links = boton.closest(".posible").dataset.links.split(" "), decision = boton.dataset.decision, esta = vuelta;
  const antes = structuredClone(datos.repetidas);
  aplicarDecision(datos.repetidas, links, decision);
  dibujar();
  try {
    await decidirRepetida(clave, links, decision);
  } catch (error) {
    if (esta !== vuelta) return;
    if (error instanceof AccesoVencido) return vencido(error);
    datos.repetidas = antes;
    avisar(`No se pudo guardar la decisión: ${error.message} Probá de nuevo.`);
    dibujar();
  }
});

// otro enlace de Telegram con el Catalogo ya abierto en la misma pestaña: solo cambia lo que va despues de #
window.addEventListener("hashchange", () => { if (clave) mostrar(clave); });

const guardada = localStorage.getItem(SESION);
if (guardada) mostrar(guardada); else pantalla({ ingreso: true });
