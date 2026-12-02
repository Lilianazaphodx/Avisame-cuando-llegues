# Nota de entrega · Agente 3 (Cartógrafo web) → Agente 05 (Frontend / Storytelling)
_24 nov 2026 · primer mapa: "Oportunidades" · v3 · 1 dic 2026 · **segundo mapa: "Tiempo" (escena 03) · 2 dic 2026**_

## Segundo mapa: "Tiempo" (escena 03) · 2 dic 2026
Isócronas de 15 min (transporte público + combi, día laborable, salida 6:30–7:30) desde la colonia que se elige en un **menú de 20 colonias** (las más pobladas de Ecatepec). Opacidad graduada: lo cercano oscuro, lo lejano tenue. Línea punteada clara = hasta 60 min. Borde tinta = colonia de salida. Puntos tinta = 20 zonas de trabajo/estudio (al pasar el mouse: nombre y minutos desde la colonia elegida). Misma red naranja, Ecatepec solo borde rosa, sin agua/áreas verdes, etiquetas al pasar el mouse.

```js
Mapa.escena({ capas:['limites','transporte','ecatepec','isocronas','origen','destinos'], encuadre:'tiempo', origen:'C01' });
Mapa.origen('C08')        // cambia la colonia; dispara 'mapa:origen' en #mapa (detail = propiedades de la colonia)
Mapa.colonias             // las 20 colonias ordenadas por población (id, nombre, poblacion, pct_empleo_60, dato…)
Mapa.origenActual
```
- Grupos nuevos: `isocronas` (bandas + contorno 60 min), `origen` (borde de la colonia + sello "Sale de …"), `destinos`. Encuadre nuevo: `tiempo`.
- La leyenda cambia sola: si la escena trae `isocronas`, muestra la de tiempos; si no, la del calor.
- Las isócronas se bajan **por colonia** (`mapas/isocronas/C01.geojson` … `C20`, ≈100 KB c/u, ≈14 KB comprimido) solo cuando se eligen.
- `index.html` (provisional) ya trae la escena 03 con el menú (`#origen-03`), el **data point vacío** (`#dato-03`, muestra "—  Dato pendiente") y la gráfica "A 60 minutos de casa" que resalta la colonia elegida. También un scrollytelling provisional con `IntersectionObserver` y el objeto `GUION` que debería pasar a `data/guion_escenas.json`.
- **Para llenar el data point:** campo `dato` (número o texto) y `dato_texto` de cada colonia en `mapas/colonias_origen.geojson`, o un valor único en `DATO_03` dentro de `index.html`.
- Capas nuevas: `isocronas/Cxx.geojson` (campos `o` colonia, `t` minuto máximo de la banda; `c60` = contorno de 60 min) y `destinos.geojson` (`nombre`, `tipo`, y los minutos desde cada colonia en `C01`…`C20`). `colonias_origen.geojson` ganó `id`, `nombre` (con acentos), `rango_pob`, `t_min`, `destinos_90min`, `salida` [lon, lat] y `dato`.
- Regenerar: `herramientas/hacer_capas_isocronas.py <Mapa_de_ISOCRONAS> mapas` (usa la salida del Agente 2; solo acceso "combi", el calibrado con la EOD).
- Tokens: `--data-seq-2…5` (bandas), `--p-luz` (contorno 60 min), `--p-tinta` (colonia y destinos), más los del primer mapa.

## Cambios v3 (1 dic 2026)
- Una sola iconografía para toda la red: líneas en naranja sodio (token del sitio `--map-red-transporte`) con borde tinta y estaciones iguales (desde zoom 11.5). Ya no hay grupo `linea3`; el sello "Indios Verdes" va con el grupo `transporte`.
- Se quitó la isócrona de 60 min (grupo `isocrona60`). El archivo `mapas/isocrona_60min.geojson` se queda para un mapa posterior.

## Cambios v2 (1 dic 2026, a pedido de la autora)
- Mapa de calor **continuo** (capa `heatmap` de MapLibre, rampa `--data-seq-1…4`) en lugar de la malla de puntos.
- **Red de transporte** completa (Metro, Metrobús, Mexibús, Cablebús, Mexicable) en tinta, con estaciones desde zoom 11; la Línea 3 sigue resaltada.
- Ecatepec **solo con borde rosa** (sin achurado).
- Se quitaron agua, áreas verdes, calles y los nombres fijos de alcaldías y destinos. **Los nombres y cifras salen al pasar el mouse** (o al tocar en el teléfono). Solo quedan fijos los sellos "Ecatepec" e "Indios Verdes" y el rótulo "60 min".
- Web: de 10 archivos (3.2 MB) a 7 (0.8 MB, ≈90 KB comprimido); coordenadas a 4 decimales; scripts con `defer`; ya no se piden glifos externos.

## Qué dejé en `Sitio_web/`
| Archivo | Dueño | Estado |
|---|---|---|
| `js/mapa.js` | Agente 3 | Listo. Crea el mapa y expone la API `Mapa` (abajo). |
| `mapas/*.geojson` | Agente 3 | Listo. 7 capas, EPSG:4326, ≈0.8 MB en total. |
| `index.html` | Agente 05 | **Mínimo provisional** para poder ver el mapa: cabecera, `#mapa`, `#escenas` con la escena 02, riel. Trae un `<script>` en línea que conecta las pestañas y dibuja las barras de "A 60 minutos de casa"; reemplázalo con `scrollytelling.js` y `charts_d3.js`. |
| `css/styles.css` | Agente 05 | Copia íntegra de `Design_system/tokens.css` (v0.2) + un bloque "SITIO · componentes" al final (panel, pestañas, barras, sellos, leyenda, popup, riel). Solo usa alias/específicos. |
| `herramientas/hacer_capas.py` | Agente 3 | Script que generó las capas desde las salidas del Agente 2 (`shapely` + `pyproj`). |
| `img/vista_previa_mapa_calor.png` | — | Captura de escritorio (1440 px). |

**Para verlo:** el navegador no deja leer GeoJSON con doble clic. En una terminal:
`cd Sitio_web && python3 -m http.server 8000` y abrir `http://localhost:8000`.

## API pública de `mapa.js`
```js
Mapa.iniciar('mapa')            // una vez; devuelve una promesa con el objeto maplibre
await Mapa.listo                // se resuelve cuando todas las capas están cargadas
Mapa.escena({ capas:[...], encuadre:'trayecto', categoria:'empleo' })   // lo que llamará scrollytelling.js
Mapa.mostrar('transporte')  /  Mapa.ocultar('transporte')
Mapa.categoria('escuelas')      // empleo | escuelas | salud | cultura (cambia malla, leyenda y popup)
Mapa.encuadre('ecatepec')       // o [[oeste,sur],[este,norte]]; deja espacio al panel de texto
Mapa.mapa                       // el mapa MapLibre por si hace falta algo más
Mapa.visibles                   // grupos encendidos
```
`escena()` apaga todo grupo que no esté en `capas`. Si no mandas `capas`, no toca la visibilidad.
Evento: `#mapa` dispara `mapa:categoria` (detail = nombre) al cambiar de categoría, por si una gráfica quiere seguirla.

### Grupos de capas (lo que va en `capas`)
| Grupo | Qué prende |
|---|---|
| `limites` | límites de alcaldías (punteado) + zonas invisibles para mostrar el nombre al pasar el mouse |
| `transporte` | red de Metro, Metrobús, Mexibús y cables (naranja con borde tinta) + estaciones (zoom ≥ 11.5) + sello "Indios Verdes" |
| `ecatepec` | borde rosa de Ecatepec + sello "Ecatepec" |
| `oportunidades` | mapa de calor de la categoría activa + zona invisible para la etiqueta con cifras |

### Encuadres con nombre
`zmvm` (CDMX + Ecatepec) · `trayecto` (Centro ↔ Ecatepec, el de la escena 02) · `ecatepec` · `centro`.

## Cómo se conecta con `guion_escenas.json` y `scrollytelling.js`
Propuesta de una entrada del guion (los campos de mapa son los que entiende `Mapa.escena`):
```json
{ "id": "02", "titulo": "Oportunidades",
  "mapa": { "capas": ["limites","transporte","ecatepec","oportunidades"],
            "encuadre": "trayecto", "categoria": "empleo" },
  "grafica": "barras_60min" }
```
En `scrollytelling.js`: cuando entre la escena N → `Mapa.escena(guion[N].mapa)`. Esperar `Mapa.listo` antes de la primera llamada.

## Capas en `mapas/` (v2)
| Archivo | Contenido | Campos |
|---|---|---|
| `oportunidades_malla.geojson` | 4,213 centros de hexágonos de ≈520 m: alimentan el mapa de calor. `metadatos` trae `zonas` y `tope_p95` | `e` empleos estimados, `es` escuelas, `sa` salud, `cu` cultura, `z` índice de la zona en `metadatos.zonas` |
| `transporte.geojson` | 31 líneas | `sistema`, `linea`, `nombre`, `l3` (1 = Metro Línea 3) |
| `estaciones.geojson` | 561 estaciones (las que comparten nombre y lugar se juntan) | `nombre`, `lineas`, `l3` |
| `isocrona_60min.geojson` | A dónde se llega en ≤ 60 min desde al menos una de las 20 colonias más pobladas de Ecatepec (combi + transporte público, día laborable 6:30–7:30) | `minutos`, `descripcion` |
| `colonias_origen.geojson` | Las 20 colonias de Ecatepec del modelo | `colonia`, `poblacion`, `mujeres`, `t_mediana`, `pct_empleo_60` |
| `limites.geojson` | 16 alcaldías + Ecatepec | `nombre`, `entidad` (CDMX/Edomex) |
| `lugares.geojson` | Puntos de Indios Verdes, Ecatepec y 20 destinos | `nombre`, `tipo`, `t_mediana` |

Para regenerar: `herramientas/hacer_capas.py` y luego `herramientas/hacer_capas_v2.py` (instrucciones dentro).

Cifras clave (reales, del modelo del Agente 2): con 60 min de viaje, la colonia mejor conectada alcanza el **28.5 %** de los empleos, la típica el **9.5 %** y la peor el **1.9 %**. Juntando las 20 colonias se cubre el 36.1 %.

## Tokens del design system que usa el mapa
Se leen en vivo con `getComputedStyle` desde `#mapa` (que lleva `data-modo="dia"`), así que si cambian en `styles.css` el mapa cambia solo:
`--map-fondo`, `--map-limite`, `--map-zona-foco` (borde de Ecatepec), `--data-seq-1…4` (rampa del calor), `--map-red-transporte` (red; definido en el bloque del sitio = `--p-sodio`), `--p-tinta` (borde de la red), `--p-luz`, `--p-vapor` (leyenda y etiquetas oscuras), `--sello-*`, `--cinta`, `--riel-*`, `--grano-opacidad`.

## Decisiones y pendientes
- Rampa del calor monótona en luminosidad (se lee también sin color). El tono más oscuro se dejó fuera para que la red de transporte se lea encima.
- Radio del calor ≈1.8 km, fijo en el terreno (no cambia de significado al hacer zoom). Peso = valor ÷ (2.5 × percentil 95), así solo los núcleos reales llegan al color más intenso.
- "Salud" = sector DENUE "Salud y asistencia social" (no solo hospitales); por eso la pestaña no dice "Hospitales".
- Los nombres de colonias de Ecatepec vienen sin acentos desde el DENUE ("Valle De Aragon"); conviene corregirlos en el ETL.
- Solo hay isócronas de día. La escena 04 (Noche) necesita que el Agente 2 corra el horario nocturno.
- Este mapa no muestra datos de violencia. Cuando lleguen, deben entrar ya agregados (malla o colonia), nunca como puntos exactos.
