# Cómo hacer un mapa web interactivo como nyc.alexhordal.ca

Tutorial paso a paso con un ejemplo de Santiago: **las farmacias de la Región Metropolitana**
(cadenas, horarios y turnos), con datos abiertos del MINSAL.

---

## ¿Necesito ArcGIS Pro?

**No.** ArcGIS Pro es un programa de escritorio para hacer análisis y mapas estáticos.
Un mapa *web* como el de Nueva York es una página HTML con JavaScript que se abre en el navegador.

| | El ejemplo de NYC | Este proyecto |
|---|---|---|
| Librería del mapa | ArcGIS Maps SDK for JavaScript | **MapLibre GL** (gratis, sin cuenta) |
| Interfaz | React + Calcite | HTML + CSS + JavaScript simple |
| Datos | GeoJSON estático | GeoJSON estático |
| Actualización | Script diario | Script de Python + GitHub Actions |
| Hosting | Su propio dominio | GitHub Pages (gratis) |

El SDK de ArcGIS para JavaScript también es gratis para proyectos personales (pide una cuenta
de desarrollador de Esri y una API key). Aquí usamos MapLibre porque no pide nada y se aprende igual.

**Lo único que necesitas instalado:** Python (ya lo tienes) y un editor de texto (VS Code).
Para publicar en internet, una cuenta gratuita en GitHub.

---

## La idea completa en un dibujo

```
  API del MINSAL  ──►  actualizar_datos.py  ──►  farmacias.geojson  ──►  index.html + app.js  ──►  navegador
   (datos crudos)       (limpia y filtra)        (datos listos)          (dibuja el mapa)
                              ▲
                     GitHub Actions lo ejecuta
                        todos los días
```

**La clave:** todo el trabajo pesado (descargar, limpiar, calcular) se hace *antes*, en Python.
La página solo lee un archivo ya preparado. Por eso no hace falta servidor ni base de datos.

---

## Estructura del proyecto

```
VISOR_FARMACIAS_SANTIAGO/
├── datos/
│   └── actualizar_datos.py      ← Paso 1: descarga y prepara los datos
├── sitio/                        ← Todo lo que se publica en internet
│   ├── index.html                ← Paso 2a: la estructura de la página
│   ├── style.css                 ← Paso 2b: los colores y el diseño
│   ├── app.js                    ← Paso 2c: el mapa y la interactividad
│   └── data/
│       ├── farmacias.geojson     ← generado por el Paso 1
│       └── meta.json             ← fecha de actualización y totales
└── .github/workflows/
    └── actualizar-y-publicar.yml ← Paso 3: automatización diaria
```

---

## Paso 0 — Buscar los datos

Lo primero es encontrar un dataset con **coordenadas** (o direcciones que puedas geocodificar)
y que ojalá se actualice solo. Fuentes buenas para Chile:

- **datos.gob.cl**: portal de datos abiertos del Estado
- **MINSAL / DEIS**: farmacias, establecimientos de salud
- **MINEDUC (datosabiertos.mineduc.cl)**: colegios con coordenadas, matrícula, SIMCE
- **IDE Chile (ide.cl)**: capas geográficas oficiales
- **Red Metropolitana de Movilidad / DTPM**: paraderos y recorridos (GTFS)

Aquí usamos la API de farmacias del MINSAL. Para mirarla, pega esto en el navegador:
`https://midas.minsal.cl/farmacia_v2/WS/getLocales.php`

Verás una lista de registros en JSON, cada uno con `local_nombre`, `comuna_nombre`, `local_lat`,
`local_lng` y los horarios. También existe `getLocalesTurnos.php`, que trae las farmacias de turno del día.

---

## Paso 1 — Preparar los datos con Python

Abre `datos/actualizar_datos.py`. Hace esto, en orden:

1. **Descarga** las dos APIs (`descargar_json`).
2. **Filtra** solo la Región Metropolitana (`fk_region == "7"`).
3. **Limpia**: quita espacios dobles, pasa los nombres a formato Título y descarta coordenadas
   fuera de la RM (hay unas 25 mal ingresadas).
4. **Crea variables nuevas**: `cadena` (agrupa los nombres en 5 categorías), `de_turno` (sí/no) y
   `buscar` (un texto para el buscador).
5. **Guarda** un GeoJSON y un `meta.json` con los totales.

Ejecútalo desde la carpeta del proyecto:

```powershell
python datos/actualizar_datos.py
```

> **Concepto clave: GeoJSON.** Es el formato estándar de datos geográficos en la web. Cada punto es
> un "Feature" con una `geometry` (coordenadas **[longitud, latitud]**, en ese orden) y `properties`
> (los atributos, como las columnas de una tabla). Puedes abrir el archivo en QGIS para revisarlo.

**Lección aprendida:** la API responde en Latin-1, no en UTF-8. Si no se decodifica bien, "Ñuñoa"
aparece como "�u�oa". Siempre revisa los caracteres especiales de tus datos.

> **¿Prefieres R?** Puedes hacer lo mismo con `jsonlite::fromJSON()`, `dplyr` y
> `sf::st_write(datos, "farmacias.geojson")`. Lo que importa es el GeoJSON que sale.

---

## Paso 2 — La página web

### 2a. `index.html`: la estructura

Define las partes de la pantalla, de arriba hacia abajo: el encabezado, la **barra de cifras**
(cuántas farmacias de cada cadena hay en la vista), el `<div id="mapa">` con los paneles flotantes
de filtros e información, y el **panel inferior con pestañas** (Lista, Detalle, Por cadena).
En el `<head>` se carga MapLibre desde internet (un CDN):

```html
<link rel="stylesheet" href="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css">
<script src="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js"></script>
```

### 2b. `style.css`: el diseño

Al principio están las **variables** (`--fondo`, `--superficie`, `--acento`, `--alto-panel`). Si
cambias los colores ahí, cambian en toda la página. El aspecto "tipo NYC" sale de tres decisiones
de diseño, no de la librería del mapa: **tema oscuro**, una **tipografía condensada en mayúsculas**
para títulos y cifras (Barlow Condensed, de Google Fonts) y **colores vivos** con un efecto de brillo.
Al final hay una regla `@media` que reordena todo en celulares.

### 2c. `app.js`: el mapa y la lógica

Está dividido en secciones numeradas. Las ideas importantes:

**1. Crear el mapa** con un mapa base gratuito:
```js
const mapa = new maplibregl.Map({
  container: "mapa",
  style: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  center: [-70.6483, -33.4569],
  zoom: 11,
});
```

**2. Agregar una fuente y una capa.** La *fuente* son los datos; la *capa* dice cómo se dibujan.
El color de cada punto depende de su cadena (con una expresión `match`, que funciona como un `switch`):
```js
mapa.addSource("farmacias", { type: "geojson", data: ... });
mapa.addLayer({
  id: "farmacias-puntos", type: "circle", source: "farmacias",
  paint: { "circle-color": ["match", ["get", "cadena"], "Cruz Verde", "#009E73", ..., "#8C8C8C"] }
});
```

**3. Filtrar** (función `aplicarFiltros`). Recorre todas las farmacias, se queda con las que cumplen
los filtros elegidos y le pasa el resultado al mapa con `setData`. Con unos pocos miles de puntos
esto es instantáneo.

**3b. El efecto de brillo** es un truco simple: una segunda capa con los mismos puntos, más
grandes, difuminados (`circle-blur: 1`) y semitransparentes, dibujada *debajo* de los puntos reales.

**4. Cifras, lista y gráfico de "lo que se ve".** Cada vez que mueves el mapa (`moveend`), se calculan las
farmacias dentro de la pantalla (`mapa.getBounds().contains(...)`) y se redibujan la barra de cifras,
la lista y las barras.

**5. Herramienta de radio.** Al hacer clic en el mapa se guarda el centro, se dibuja un círculo y
se filtran las farmacias cuya **distancia haversine** al centro es menor al radio. Es el mismo
concepto de *buffer* que viste en el diplomado, calculado en el navegador.

**6. "Abierta ahora".** Compara la hora de Santiago con el horario de apertura y cierre. Si cierra
"antes" de abrir (por ejemplo, de 09:00 a 08:59), el horario cruza la medianoche.

### Probarlo en tu computador

El navegador no deja leer archivos locales con `fetch`, así que hay que levantar un servidor
local muy simple (viene con Python):

```powershell
python -m http.server 8770 --directory sitio
```

Abre <http://localhost:8770> en el navegador. Para detenerlo, presiona `Ctrl + C`.

> Si cambias algo en `app.js` o `style.css`, guarda y recarga la página (`Ctrl + F5`).

---

## Paso 3 — Publicarlo en internet (gratis) con GitHub Pages

1. Crea una cuenta en <https://github.com> e instala **GitHub Desktop** (es más fácil que la terminal).
2. En GitHub Desktop: *File → Add local repository* → elige la carpeta `VISOR_FARMACIAS_SANTIAGO`
   → *create a repository* → *Publish repository* (desmarca "Keep this code private" para que
   Pages sea gratis).
3. En github.com, entra al repositorio → **Settings → Pages** → en *Source* elige **GitHub Actions**.
4. Ve a la pestaña **Actions** → "Actualizar datos y publicar" → **Run workflow**.
5. En uno o dos minutos tu mapa queda en `https://TU-USUARIO.github.io/VISOR_FARMACIAS_SANTIAGO/`.

Desde ahí, el archivo `.github/workflows/actualizar-y-publicar.yml` hace que GitHub:
- **todos los días a las 11:00 UTC** ejecute `actualizar_datos.py`,
- guarde los datos nuevos (los turnos cambian cada día),
- y vuelva a publicar el sitio.

Así funciona el mapa de Nueva York: nadie lo actualiza a mano.

---

## Paso 4 — Hacerlo tuyo: ejercicios

Ordenados de más fácil a más difícil:

1. **Cambia los colores** en el objeto `COLORES` de `app.js` y el color `--acento` de `style.css`.
2. **Cambia el mapa base** por uno claro:
   `https://basemaps.cartocdn.com/gl/positron-gl-style/style.json`
3. **Agrega una cadena** (por ejemplo "Knop") en `CADENAS` del script de Python y en `COLORES` de `app.js`.
4. **Agrega un mapa de calor** con una capa `type: "heatmap"` sobre la misma fuente (revisa la
   documentación de MapLibre).
5. **Agrega los límites comunales** como otra capa (`type: "line"`), con un GeoJSON de comunas de
   la IDE o de la BCN.
6. **Indicador por comuna**: en Python, cruza con la población del Censo y calcula farmacias por
   cada 10.000 habitantes. Dibújalo como coropleta (`type: "fill"`).
7. **Cambia todo el tema**: usa el directorio de colegios del MINEDUC y colorea por
   categoría de desempeño (Alto, Medio, Medio-Bajo, Insuficiente). Así queda casi igual al ejemplo
   de NYC, que colorea por nota A, B y C.

---

## Referencias útiles

- Documentación y ejemplos de MapLibre: <https://maplibre.org/maplibre-gl-js/docs/examples/>
- Expresiones de estilo (`match`, `case`, `interpolate`): <https://maplibre.org/maplibre-style-spec/expressions/>
- Revisar un GeoJSON rápido: <https://geojson.io>
- Si quieres probar el camino de Esri: <https://developers.arcgis.com/javascript/latest/>
