/* =====================================================================
   PASO 2 DEL PROYECTO: el mapa interactivo.

   Cómo funciona, en una frase: cargamos un GeoJSON, lo filtramos en
   JavaScript según lo que elija la persona, y le pasamos el resultado
   al mapa (MapLibre) para que lo dibuje.
   ===================================================================== */

// ---------- 1. Configuración ----------
// Colores vivos para que resalten sobre el mapa oscuro
const COLORES = {
  "Cruz Verde": "#2ed3a0",
  "Ahumada": "#4ea8ff",
  "Salcobrand": "#ff8a3d",
  "Dr. Simi": "#f26bc4",
  "Independiente / otra": "#a3aab5",
};
const AMARILLO = "#ffd23f"; // farmacias de turno y elementos activos
const CADENAS = Object.keys(COLORES);
const MAX_LISTA = 150; // cuántas farmacias mostrar en la lista

// Estado de los filtros: todo lo que la persona puede cambiar
const filtros = {
  texto: "",
  cadenas: new Set(CADENAS),
  comuna: "",
  soloTurno: false,
  soloAbiertas: false,
  radio: null, // { centro: [lng, lat], metros: 1000 }
};

let todas = [];          // todas las farmacias (features del GeoJSON)
let filtradas = [];      // las que pasan los filtros
let esperandoPunto = false;

// ---------- 2. Crear el mapa ----------
const mapa = new maplibregl.Map({
  container: "mapa",
  // Mapa base oscuro y gratuito de CARTO (no requiere API key)
  style: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  center: [-70.6483, -33.4569], // Santiago
  zoom: 11,
});
mapa.addControl(new maplibregl.NavigationControl(), "top-right");
mapa.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
mapa.addControl(new maplibregl.GeolocateControl(), "top-right");

// ---------- 3. Cargar los datos y dibujar las capas ----------
// La descarga de datos parte de inmediato, en paralelo con el mapa base
const datosListos = Promise.all([
  fetch("data/farmacias.geojson").then((r) => r.json()),
  fetch("data/meta.json").then((r) => r.json()),
]);

mapa.on("load", async () => {
  const [geojson, meta] = await datosListos;
  todas = geojson.features;

  // Fuente de datos (empieza vacía; la llenamos con aplicarFiltros)
  mapa.addSource("farmacias", { type: "geojson", data: vacio() });
  mapa.addSource("radio", { type: "geojson", data: vacio() });

  // Capa del círculo de búsqueda
  mapa.addLayer({
    id: "radio-relleno", type: "fill", source: "radio",
    paint: { "fill-color": AMARILLO, "fill-opacity": 0.06 },
  });
  mapa.addLayer({
    id: "radio-borde", type: "line", source: "radio",
    paint: { "line-color": AMARILLO, "line-width": 1.5, "line-dasharray": [2, 2] },
  });

  // El color depende de la cadena ("match" funciona como un switch)
  const colorPorCadena = ["match", ["get", "cadena"], ...CADENAS.flatMap((c) => [c, COLORES[c]]), "#a3aab5"];

  // Capa de "brillo": el mismo punto, más grande y difuminado, debajo del punto real
  mapa.addLayer({
    id: "farmacias-brillo",
    type: "circle",
    source: "farmacias",
    paint: {
      "circle-color": colorPorCadena,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 7, 15, 18],
      "circle-blur": 1,
      "circle-opacity": 0.45,
    },
  });

  // Capa de puntos
  mapa.addLayer({
    id: "farmacias-puntos",
    type: "circle",
    source: "farmacias",
    paint: {
      "circle-color": colorPorCadena,
      // Más grandes al acercarse; las de turno, un poco más grandes
      "circle-radius": [
        "interpolate", ["linear"], ["zoom"],
        9, ["case", ["get", "de_turno"], 4.5, 2.5],
        15, ["case", ["get", "de_turno"], 10, 6.5],
      ],
      // Las de turno llevan un anillo amarillo
      "circle-stroke-color": ["case", ["get", "de_turno"], AMARILLO, "rgba(0,0,0,0.6)"],
      "circle-stroke-width": ["case", ["get", "de_turno"], 2.5, 0.5],
    },
  });

  // Capa para resaltar la farmacia seleccionada
  mapa.addLayer({
    id: "seleccion", type: "circle", source: "farmacias",
    filter: ["==", ["get", "id"], ""],
    paint: { "circle-radius": 15, "circle-color": "rgba(0,0,0,0)",
             "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 },
  });

  armarControles(meta);
  aplicarFiltros();
});

// ---------- 4. Filtrar ----------
function aplicarFiltros() {
  const texto = normalizar(filtros.texto);
  const ahora = horaSantiago();

  filtradas = todas.filter((f) => {
    const p = f.properties;
    if (!filtros.cadenas.has(p.cadena)) return false;
    if (filtros.comuna && p.comuna !== filtros.comuna) return false;
    if (filtros.soloTurno && !p.de_turno) return false;
    if (filtros.soloAbiertas && !estaAbierta(p, ahora)) return false;
    if (texto && !normalizar(p.buscar).includes(texto)) return false;
    if (filtros.radio && distanciaMetros(filtros.radio.centro, f.geometry.coordinates) > filtros.radio.metros) return false;
    return true;
  });

  mapa.getSource("farmacias").setData({ type: "FeatureCollection", features: filtradas });
  actualizarVista();
}

// Cifras, lista y gráfico: solo lo que se ve en pantalla
function actualizarVista() {
  const limites = mapa.getBounds();
  const visibles = filtradas.filter((f) => limites.contains(f.geometry.coordinates));
  dibujarCifras(visibles);
  dibujarLista(visibles);
  dibujarGrafico(visibles);
}
mapa.on("moveend", () => { if (todas.length) actualizarVista(); });

// ---------- 5. Interacción con el mapa ----------
mapa.on("click", "farmacias-puntos", (e) => {
  if (esperandoPunto) return; // en modo radio, el clic elige el centro
  mostrarFicha(e.features[0]);
});
mapa.on("mouseenter", "farmacias-puntos", () => (mapa.getCanvas().style.cursor = "pointer"));
mapa.on("mouseleave", "farmacias-puntos", () => (mapa.getCanvas().style.cursor = esperandoPunto ? "crosshair" : ""));

mapa.on("click", (e) => {
  if (!esperandoPunto) return;
  esperandoPunto = false;
  mapa.getCanvas().style.cursor = "";
  document.getElementById("aviso-radio").hidden = true;
  document.getElementById("activar-radio").classList.remove("esperando");
  document.getElementById("activar-radio").textContent = "Elegir otro punto";
  document.getElementById("quitar-radio").hidden = false;
  filtros.radio = { centro: [e.lngLat.lng, e.lngLat.lat], metros: Number(document.getElementById("radio-metros").value) };
  dibujarRadio();
  aplicarFiltros();
});

// ---------- 6. Controles del panel ----------
function armarControles(meta) {
  // Chips de cadena
  const contChips = document.getElementById("filtro-cadenas");
  CADENAS.forEach((c) => {
    const b = document.createElement("button");
    b.className = "chip";
    b.setAttribute("aria-pressed", "true");
    b.innerHTML = `<span class="punto" style="background:${COLORES[c]}"></span>${c}`;
    b.onclick = () => {
      filtros.cadenas.has(c) ? filtros.cadenas.delete(c) : filtros.cadenas.add(c);
      b.setAttribute("aria-pressed", filtros.cadenas.has(c));
      aplicarFiltros();
    };
    contChips.appendChild(b);
  });
  document.getElementById("limpiar-cadenas").onclick = () => {
    CADENAS.forEach((c) => filtros.cadenas.add(c));
    contChips.querySelectorAll(".chip").forEach((b) => b.setAttribute("aria-pressed", "true"));
    aplicarFiltros();
  };

  // Lista de comunas (a partir de los datos)
  const selectComuna = document.getElementById("filtro-comuna");
  [...new Set(todas.map((f) => f.properties.comuna))]
    .sort((a, b) => a.localeCompare(b, "es"))
    .forEach((c) => selectComuna.add(new Option(c, c)));
  selectComuna.onchange = () => {
    filtros.comuna = selectComuna.value;
    aplicarFiltros();
    if (filtros.comuna) acercarA(filtradas);
  };

  // Buscador (espera 200 ms después de escribir)
  let espera;
  document.getElementById("buscador").oninput = (e) => {
    clearTimeout(espera);
    espera = setTimeout(() => { filtros.texto = e.target.value; aplicarFiltros(); }, 200);
  };

  document.getElementById("solo-turno").onchange = (e) => { filtros.soloTurno = e.target.checked; aplicarFiltros(); };
  document.getElementById("solo-abiertas").onchange = (e) => { filtros.soloAbiertas = e.target.checked; aplicarFiltros(); };

  // Herramienta de radio
  const slider = document.getElementById("radio-metros");
  slider.oninput = () => {
    document.getElementById("radio-texto").textContent = `${Number(slider.value).toLocaleString("es-CL")} m`;
    if (filtros.radio) { filtros.radio.metros = Number(slider.value); dibujarRadio(); aplicarFiltros(); }
  };
  slider.oninput(); // muestra el valor real del deslizador al cargar
  document.getElementById("activar-radio").onclick = (e) => {
    esperandoPunto = true;
    mapa.getCanvas().style.cursor = "crosshair";
    e.target.classList.add("esperando");
    e.target.textContent = "Haz clic en el mapa…";
    document.getElementById("aviso-radio").hidden = false;
  };
  document.getElementById("quitar-radio").onclick = (e) => {
    filtros.radio = null;
    e.target.hidden = true;
    document.getElementById("activar-radio").textContent = "Elegir un punto en el mapa";
    mapa.getSource("radio").setData(vacio());
    aplicarFiltros();
  };

  // Botones del encabezado: abren o cierran los paneles flotantes
  document.querySelectorAll(".icono[data-panel]").forEach((b) => {
    b.onclick = () => {
      const abrir = !b.classList.contains("activo");
      document.querySelectorAll(".icono[data-panel]").forEach((x) => x.classList.toggle("activo", abrir && x === b));
      document.querySelectorAll(".flotante").forEach((p) => p.classList.toggle("visible", abrir && p.id === b.dataset.panel));
    };
  });

  // En celulares el panel de filtros parte cerrado para no tapar el mapa
  if (window.innerWidth < 760) document.querySelector(".icono[data-panel='panel-filtros']").click();

  // Pestañas del panel inferior
  document.querySelectorAll(".pestana").forEach((b) => {
    b.onclick = () => abrirPestana(b.dataset.pestana);
  });

  // Contraer / expandir el panel inferior (el mapa se agranda)
  document.getElementById("plegar").onclick = () => {
    document.getElementById("panel-inferior").classList.toggle("plegado");
    mapa.resize();
  };

  // Panel de información
  document.getElementById("meta-fecha").textContent = new Date(meta.actualizado)
    .toLocaleString("es-CL", { dateStyle: "long", timeStyle: "short", timeZone: "America/Santiago" });
  document.getElementById("meta-total").textContent = meta.total.toLocaleString("es-CL");
  document.getElementById("meta-turno").textContent = meta.de_turno.toLocaleString("es-CL");
  document.getElementById("meta-comunas").textContent = meta.comunas;
  const cuenta = Object.fromEntries(meta.por_cadena);
  document.getElementById("leyenda").innerHTML = CADENAS.map((c) =>
    `<li><span class="punto" style="background:${COLORES[c]}"></span>${c} <span class="nota">(${(cuenta[c] || 0).toLocaleString("es-CL")})</span></li>`
  ).join("");
}

// ---------- 7. Dibujar cifras, lista, gráfico, ficha y radio ----------
function dibujarCifras(visibles) {
  const conteo = contarPorCadena(visibles);
  document.getElementById("contador").textContent = visibles.length.toLocaleString("es-CL");
  document.getElementById("contador-turno").textContent =
    visibles.filter((f) => f.properties.de_turno).length.toLocaleString("es-CL");
  document.getElementById("cifras-cadenas").innerHTML = CADENAS.map((c) =>
    `<span class="cifra-cadena"><strong style="color:${COLORES[c]}">${conteo[c].toLocaleString("es-CL")}</strong>${c}</span>`
  ).join("");
}

function contarPorCadena(features) {
  const conteo = Object.fromEntries(CADENAS.map((c) => [c, 0]));
  features.forEach((f) => conteo[f.properties.cadena]++);
  return conteo;
}

function abrirPestana(id) {
  document.querySelectorAll(".pestana").forEach((b) => b.classList.toggle("activa", b.dataset.pestana === id));
  document.querySelectorAll(".contenido-pestana").forEach((c) => c.classList.toggle("visible", c.id === id));
  const panel = document.getElementById("panel-inferior");
  if (panel.classList.contains("plegado")) { panel.classList.remove("plegado"); mapa.resize(); }
}

function dibujarLista(visibles) {
  const ordenadas = [...visibles].sort((a, b) =>
    (b.properties.de_turno - a.properties.de_turno) || a.properties.nombre.localeCompare(b.properties.nombre, "es"));
  const ul = document.getElementById("lista");
  ul.innerHTML = "";
  ordenadas.slice(0, MAX_LISTA).forEach((f) => {
    const p = f.properties;
    const li = document.createElement("li");
    li.innerHTML = `
      <span class="punto" style="background:${COLORES[p.cadena]}"></span>
      <span class="nombre">${esc(p.nombre)}${p.de_turno ? '<span class="etiqueta-turno">TURNO</span>' : ""}</span>
      <span class="detalle">${esc(p.direccion)}, ${esc(p.comuna)}</span>`;
    li.onclick = () => { mapa.flyTo({ center: f.geometry.coordinates, zoom: 16 }); mostrarFicha(f); };
    ul.appendChild(li);
  });
  if (!ordenadas.length) {
    ul.innerHTML = '<li class="mas">Ninguna farmacia cumple los filtros en esta zona. Aleja el mapa, agranda el radio o quita filtros.</li>';
  }
  if (ordenadas.length > MAX_LISTA) {
    ul.insertAdjacentHTML("beforeend",
      `<li class="mas">… y ${ordenadas.length - MAX_LISTA} más. Acerca el mapa o usa los filtros.</li>`);
  }
}

function dibujarGrafico(visibles) {
  const conteo = contarPorCadena(visibles);
  const max = Math.max(1, ...Object.values(conteo));
  document.getElementById("barras").innerHTML = CADENAS.map((c) => `
    <div class="barra-fila">
      <span>${c}</span>
      <div class="barra-fondo"><div class="barra-relleno" style="width:${(conteo[c] / max) * 100}%;background:${COLORES[c]}"></div></div>
      <span class="barra-valor">${conteo[c].toLocaleString("es-CL")}</span>
    </div>`).join("");
}

function mostrarFicha(f) {
  const p = f.properties;
  const abierta = estaAbierta(p, horaSantiago());
  const [lng, lat] = f.geometry.coordinates;
  const dato = (titulo, valor) => `<div class="dato"><span>${titulo}</span><span>${valor}</span></div>`;
  document.getElementById("ficha").innerHTML = `
    <h3>${esc(p.nombre)}${p.de_turno ? '<span class="etiqueta-turno">DE TURNO HOY</span>' : ""}</h3>
    ${dato("Cadena", `<span class="punto" style="background:${COLORES[p.cadena]}"></span> ${esc(p.cadena)}`)}
    ${dato("Dirección", `${esc(p.direccion)}, ${esc(p.comuna)}`)}
    ${dato("Horario hoy", p.abre && p.cierra ? `${p.abre} a ${p.cierra}` : "Sin información")}
    ${dato("Estado", `<span class="estado ${abierta ? "abierta" : "cerrada"}">${abierta ? "Abierta ahora" : "Cerrada ahora"}</span>`)}
    ${dato("Teléfono", p.telefono ? `<a href="tel:${esc(p.telefono)}">${esc(p.telefono)}</a>` : "Sin información")}
    ${dato("Cómo llegar", `<a href="https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}" target="_blank" rel="noopener">Abrir en Google Maps ↗</a>`)}`;
  abrirPestana("pestana-detalle");
  mapa.setFilter("seleccion", ["==", ["get", "id"], p.id]);
}

function dibujarRadio() {
  const { centro, metros } = filtros.radio;
  const pasos = 64, puntos = [];
  for (let i = 0; i <= pasos; i++) {
    const ang = (i / pasos) * 2 * Math.PI;
    const dLat = (metros / 111320) * Math.sin(ang);
    const dLng = (metros / (111320 * Math.cos((centro[1] * Math.PI) / 180))) * Math.cos(ang);
    puntos.push([centro[0] + dLng, centro[1] + dLat]);
  }
  mapa.getSource("radio").setData({ type: "Feature", geometry: { type: "Polygon", coordinates: [puntos] } });
  mapa.fitBounds(limitesDe(puntos), { padding: 40 });
}

// ---------- 8. Funciones de apoyo ----------
function vacio() { return { type: "FeatureCollection", features: [] }; }

// Quita tildes y pasa a mayúsculas: "Ñuñoa" y "nunoa" se encuentran igual
function normalizar(t) {
  return (t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();
}

// Evita que un texto de los datos se interprete como HTML
function esc(t) {
  return String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Hora actual en Santiago, como "HH:MM" (funciona aunque el computador esté en otro huso)
function horaSantiago() {
  return new Date().toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Santiago" });
}

// Abierta si la hora actual está entre apertura y cierre.
// Si cierra "antes" de abrir (ej. 09:00 a 08:59), el horario cruza la medianoche.
function estaAbierta(p, ahora) {
  if (!p.abre || !p.cierra) return false;
  if (p.abre === p.cierra) return true; // mismo horario de apertura y cierre = 24 horas
  if (p.abre <= p.cierra) return ahora >= p.abre && ahora <= p.cierra;
  return ahora >= p.abre || ahora <= p.cierra;
}

// Distancia en metros entre dos puntos [lng, lat] (fórmula del haversine)
function distanciaMetros([lng1, lat1], [lng2, lat2]) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function limitesDe(coords) {
  const b = new maplibregl.LngLatBounds(coords[0], coords[0]);
  coords.forEach((c) => b.extend(c));
  return b;
}

function acercarA(features) {
  if (!features.length) return;
  mapa.fitBounds(limitesDe(features.map((f) => f.geometry.coordinates)), { padding: 60, maxZoom: 15 });
}
