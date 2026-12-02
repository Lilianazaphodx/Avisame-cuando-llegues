/* ==========================================================================
   mapa.js · Avísame cuando llegues · v2 (2026-12-01)
   Crea el mapa (MapLibre GL) y sabe prender/apagar capas, cambiar la categoría
   del mapa de calor y moverse a un encuadre. No escucha el scroll: eso lo hace
   scrollytelling.js, que solo llama a Mapa.escena({...}).

   Uso desde otros archivos:
     await Mapa.listo;
     Mapa.escena({ capas:['limites','transporte','linea3','ecatepec','oportunidades','isocrona60'],
                   encuadre:'trayecto', categoria:'empleo' });
     Mapa.categoria('escuelas');      // empleo | escuelas | salud | cultura
     Mapa.mostrar('isocrona60'); Mapa.ocultar('isocrona60');
     Mapa.encuadre('ecatepec');       // o [[oeste,sur],[este,norte]]

   v2: mapa de calor continuo (capa heatmap) en lugar de puntos; red de
   transporte en tinta; Ecatepec solo con borde; sin agua, áreas verdes ni
   calles; nombres solo al pasar el mouse (o al tocar en el teléfono);
   menos archivos y más ligeros (≈0.8 MB en total, ≈90 KB comprimido).

   Criterio ético: este archivo nunca dibuja puntos exactos de personas ni de
   hechos de violencia. Las capas de riesgo que se agreguen deben venir ya
   agregadas (malla o colonia), como la malla de oportunidades.
   ========================================================================== */
(function () {
  'use strict';

  const RUTA = 'mapas/';

  // Encuadres con nombre (lon/lat, EPSG:4326)
  const ENCUADRES = {
    zmvm:     [[-99.26, 19.28], [-98.96, 19.66]],
    trayecto: [[-99.21, 19.37], [-98.97, 19.67]],
    ecatepec: [[-99.12, 19.50], [-98.96, 19.67]],
    centro:   [[-99.21, 19.38], [-99.10, 19.47]]
  };

  // Categorías del mapa de calor → campo en oportunidades_malla.geojson
  const CATEGORIAS = {
    empleo:   { campo: 'e',  tope: 'empleos',  titulo: 'Concentración de empleo', unidad: 'empleos (aprox.)' },
    escuelas: { campo: 'es', tope: 'escuelas', titulo: 'Concentración de escuelas', unidad: 'escuelas' },
    salud:    { campo: 'sa', tope: 'salud',    titulo: 'Concentración de clínicas y hospitales', unidad: 'lugares de salud' },
    cultura:  { campo: 'cu', tope: 'cultura',  titulo: 'Concentración de cultura y deporte', unidad: 'espacios de cultura' }
  };

  // Grupos de capas que se prenden/apagan juntos
  const GRUPOS = {
    limites:       ['limites', 'limites-zona'],
    transporte:    ['transporte', 'estaciones'],
    linea3:        ['linea3-borde', 'linea3'],
    ecatepec:      ['ecatepec-borde'],
    oportunidades: ['calor', 'calor-zona'],
    isocrona60:    ['isocrona60']
  };
  const GRUPOS_HTML = { ecatepec: [], linea3: [], isocrona60: [] };

  const nf = new Intl.NumberFormat('es-MX');
  let mapa, contenedor, metadatos = {}, categoriaActual = 'empleo', etiqueta;
  const visibles = new Set();

  /* ---------- tokens del design system ---------- */
  const token = (n) => getComputedStyle(contenedor).getPropertyValue(n).trim();
  const rgba = (hex, a) => {
    const h = hex.replace('#', '');
    return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
  };
  function colores() {
    return {
      fondo: token('--map-fondo'), texto2: token('--c-texto-2'), limite: token('--map-limite'),
      foco: token('--map-zona-foco'), l3: token('--p-l3'), tinta: token('--p-tinta'), luz: token('--p-luz'),
      isocrona: token('--c-texto'), seq: [1, 2, 3, 4, 5].map((i) => token('--data-seq-' + i))
    };
  }

  const cargar = (n) => fetch(RUTA + n).then((r) => {
    if (!r.ok) throw new Error('No se pudo leer ' + RUTA + n);
    return r.json();
  });

  // píxeles por metro en cada zoom, a la latitud de la CDMX
  const pxPorM = (z) => Math.pow(2, z) / (156543.03 * Math.cos(19.43 * Math.PI / 180));

  /* ---------- mapa de calor ---------- */
  function pesoCalor(cat) {
    const c = CATEGORIAS[cat], tope = (metadatos.tope_p95 && metadatos.tope_p95[c.tope]) || 1;
    // 0 a 1 respecto a 2.5 × el percentil 95: solo los verdaderos núcleos llegan al color más intenso
    return ['min', 1, ['/', ['get', c.campo], tope * 2.5]];
  }
  function rampa(C) {
    return ['interpolate', ['linear'], ['heatmap-density'],
      0, rgba(C.seq[0], 0),
      0.08, rgba(C.seq[0], 0.4),
      0.3, rgba(C.seq[1], 0.75),
      0.6, rgba(C.seq[2], 0.88),
      1, rgba(C.seq[3], 0.95)];   // sin el tono casi negro: así la red de transporte se sigue leyendo encima
  }

  /* ---------- capas ---------- */
  function agregarCapas(datos, C) {
    const sep = metadatos.separacion_m || 520;
    Object.entries({ limites: datos.limites, transporte: datos.transporte, estaciones: datos.estaciones,
      isocrona: datos.isocrona, malla: datos.malla }).forEach(([id, d]) => mapa.addSource(id, { type: 'geojson', data: d }));

    // el radio sigue al terreno: siempre ≈3.5 hexágonos (≈1.8 km), sin importar el zoom
    const radioCalor = ['interpolate', ['exponential', 2], ['zoom'], 9, 3.5 * sep * pxPorM(9), 15, 3.5 * sep * pxPorM(15)];
    const lineaAncho = (a, b) => ['interpolate', ['linear'], ['zoom'], 10, a, 14, b];

    [
      // zonas invisibles para el mouse (alcaldías y hexágonos)
      { id: 'limites-zona', type: 'fill', source: 'limites', paint: { 'fill-color': C.fondo, 'fill-opacity': 0 } },
      { id: 'calor', type: 'heatmap', source: 'malla', maxzoom: 16,
        paint: {
          'heatmap-weight': pesoCalor('empleo'),
          'heatmap-radius': radioCalor,
          'heatmap-intensity': 1.2,
          'heatmap-color': rampa(C),
          'heatmap-opacity': 0.9
        } },
      { id: 'calor-zona', type: 'circle', source: 'malla',
        paint: { 'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 9, 0.5 * sep * pxPorM(9), 15, 0.5 * sep * pxPorM(15)], 'circle-opacity': 0 } },
      { id: 'limites', type: 'line', source: 'limites', filter: ['==', ['get', 'entidad'], 'CDMX'],
        paint: { 'line-color': C.limite, 'line-width': 0.8, 'line-opacity': 0.7, 'line-dasharray': [3, 2] } },
      { id: 'ecatepec-borde', type: 'line', source: 'limites', filter: ['==', ['get', 'entidad'], 'Edomex'],
        paint: { 'line-color': C.foco, 'line-width': 2.5 } },
      { id: 'isocrona60', type: 'line', source: 'isocrona', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': C.isocrona, 'line-width': 2, 'line-dasharray': [0.1, 2.2], 'line-opacity': 0.8 } },
      // red de transporte en tinta: destaca sobre el gris y sobre el calor
      { id: 'transporte', type: 'line', source: 'transporte', filter: ['==', ['get', 'l3'], 0],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': C.tinta, 'line-width': lineaAncho(1.2, 2.6), 'line-opacity': 0.85 } },
      { id: 'linea3-borde', type: 'line', source: 'transporte', filter: ['==', ['get', 'l3'], 1],
        layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.tinta, 'line-width': lineaAncho(6, 9) } },
      { id: 'linea3', type: 'line', source: 'transporte', filter: ['==', ['get', 'l3'], 1],
        layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.l3, 'line-width': lineaAncho(3.5, 6) } },
      { id: 'estaciones', type: 'circle', source: 'estaciones', minzoom: 11,
        paint: { 'circle-radius': lineaAncho(2, 4.5), 'circle-color': C.luz, 'circle-stroke-color': C.tinta, 'circle-stroke-width': 1.5 } }
    ].forEach((c) => mapa.addLayer(c));
  }

  function marcador(html, lngLat, ancla, grupo, offset) {
    const el = document.createElement('div');
    el.innerHTML = html;
    const m = new maplibregl.Marker({ element: el.firstElementChild, anchor: ancla || 'center', offset: offset || [0, 0] })
      .setLngLat(lngLat).addTo(mapa);
    if (grupo) GRUPOS_HTML[grupo].push(m);
    return m;
  }

  // Solo quedan fijos los dos anclajes del relato; todo lo demás aparece al pasar el mouse
  function agregarAnclas(datos) {
    const eca = datos.lugares.features.find((f) => f.properties.tipo === 'municipio');
    marcador('<div class="sello cinta">Ecatepec</div>', eca.geometry.coordinates, 'center', 'ecatepec');
    const iv = datos.lugares.features.find((f) => f.properties.tipo === 'estacion');
    marcador('<div class="estacion" aria-hidden="true"></div>', iv.geometry.coordinates, 'center', 'linea3');
    marcador('<div class="sello l3">Indios Verdes</div>', iv.geometry.coordinates, 'left', 'linea3', [16, 4]);
    const g = datos.isocrona.features[0].geometry;
    const anillos = g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => p[0]);
    let sur = anillos[0][0];
    anillos.forEach((a) => a.forEach((p) => { if (p[1] < sur[1]) sur = p; }));
    marcador('<div class="etq isocrona">60 min →</div>', sur, 'top', 'isocrona60', [0, 6]);
  }

  /* ---------- etiqueta al pasar el mouse ---------- */
  const ORDEN = ['estaciones', 'linea3', 'transporte', 'calor-zona', 'limites-zona'];
  function textoEtiqueta(f) {
    const p = f.properties, id = f.layer.id;
    if (id === 'estaciones') return `<div class="pop"><h4>${p.nombre}</h4><div class="nota">${p.lineas}</div></div>`;
    if (id === 'transporte' || id === 'linea3') return `<div class="pop"><h4>${p.sistema} ${p.linea}</h4><div class="nota">${p.nombre}</div></div>`;
    if (id === 'calor-zona') {
      const c = CATEGORIAS[categoriaActual], zona = (metadatos.zonas || [])[p.z] || '';
      const v = p[c.campo];
      const fila = (t, x) => `<dt>${t}</dt><dd>${nf.format(x)}</dd>`;
      return `<div class="pop"><h4>${zona}</h4>
        <div class="grande">${categoriaActual === 'empleo' ? '≈ ' : ''}${nf.format(v)} <small>${c.unidad}</small></div>
        <dl>${categoriaActual !== 'empleo' ? fila('Empleos (aprox.)', p.e) : ''}${fila('Escuelas', p.es)}${fila('Salud', p.sa)}${fila('Cultura y deporte', p.cu)}</dl>
        <div class="nota" style="margin-top:6px">Zona de ≈${metadatos.separacion_m || 520} m</div></div>`;
    }
    if (id === 'limites-zona') return `<div class="pop"><h4>${p.nombre}</h4></div>`;
    return '';
  }
  function alPasar(e) {
    const capas = ORDEN.filter((id) => mapa.getLayer(id) && mapa.getLayoutProperty(id, 'visibility') !== 'none');
    const f = mapa.queryRenderedFeatures([[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]], { layers: capas })
      .sort((a, b) => ORDEN.indexOf(a.layer.id) - ORDEN.indexOf(b.layer.id))[0];
    if (!f) { etiqueta.remove(); mapa.getCanvas().style.cursor = ''; return; }
    mapa.getCanvas().style.cursor = 'default';
    etiqueta.setLngLat(e.lngLat).setHTML(textoEtiqueta(f)).addTo(mapa);
  }

  /* ---------- leyenda ---------- */
  function leyenda(C) {
    let el = contenedor.querySelector('.leyenda');
    if (!el) {
      el = document.createElement('details');
      el.className = 'leyenda';
      if (window.matchMedia('(min-width: 768px)').matches) el.open = true;
      contenedor.appendChild(el);
    }
    const cat = CATEGORIAS[categoriaActual];
    el.innerHTML = `
      <summary>Leyenda</summary>
      <div class="titulo">${cat.titulo}</div>
      <div class="rampa-calor" style="background:linear-gradient(90deg,${rgba(C.seq[0], 0.4)},${C.seq[1]},${C.seq[2]},${C.seq[3]})"></div>
      <div class="cortes"><span>menos</span><span>más</span></div>
      <ul>
        <li><i style="height:0;border-top:2.5px solid ${C.foco}"></i>Ecatepec</li>
        <li><i style="height:6px;background:${C.l3};outline:1.5px solid ${token('--p-luz')}"></i>Metro Línea 3</li>
        <li><i style="height:0;border-top:2px solid ${token('--p-luz')}"></i>Metro, Metrobús, Mexibús y cables</li>
        <li><i style="height:0;border-top:3px dotted ${token('--p-luz')}"></i>60 min desde Ecatepec</li>
      </ul>
      <div class="fuente">Pasa el mouse (o toca) para ver nombres y cifras. Fuente: INEGI, DENUE 2025 · isócronas en transporte público (GTFS CDMX, combi aproximada) · © OpenStreetMap</div>`;
  }

  /* ---------- API pública ---------- */
  function fijarVisibilidad(grupo, ver) {
    (GRUPOS[grupo] || []).forEach((id) => mapa.getLayer(id) && mapa.setLayoutProperty(id, 'visibility', ver ? 'visible' : 'none'));
    (GRUPOS_HTML[grupo] || []).forEach((m) => { m.getElement().style.display = ver ? '' : 'none'; });
    ver ? visibles.add(grupo) : visibles.delete(grupo);
  }
  const mostrar = (g) => fijarVisibilidad(g, true);
  const ocultar = (g) => fijarVisibilidad(g, false);

  function categoria(nombre) {
    if (!CATEGORIAS[nombre]) return;
    categoriaActual = nombre;
    mapa.setPaintProperty('calor', 'heatmap-weight', pesoCalor(nombre));
    mapa.setFilter('calor-zona', ['>', ['get', CATEGORIAS[nombre].campo], 0]);
    leyenda(colores());
    etiqueta && etiqueta.remove();
    contenedor.dispatchEvent(new CustomEvent('mapa:categoria', { detail: nombre }));
  }

  function encuadre(e, opciones) {
    const b = typeof e === 'string' ? ENCUADRES[e] : e;
    if (!b) return;
    const ancho = contenedor.clientWidth;
    const izq = ancho >= 1100 ? 480 : ancho >= 768 ? Math.round(ancho * 0.45) : 24;
    mapa.fitBounds(b, Object.assign({ padding: { top: ancho < 768 ? 220 : 40, bottom: 90, left: izq, right: ancho >= 768 ? 40 : 24 },
      duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1600 }, opciones || {}));
  }

  function escena(cfg) {
    cfg = cfg || {};
    if (cfg.capas) Object.keys(Object.assign({}, GRUPOS, GRUPOS_HTML)).forEach((g) => fijarVisibilidad(g, cfg.capas.includes(g)));
    if (cfg.categoria) categoria(cfg.categoria);
    if (cfg.encuadre) encuadre(cfg.encuadre);
  }

  function iniciar(id) {
    contenedor = document.getElementById(id || 'mapa');
    if (!contenedor.dataset.modo) contenedor.dataset.modo = 'dia';
    const C = colores();
    mapa = new maplibregl.Map({
      container: contenedor,
      style: { version: 8, sources: {}, layers: [{ id: 'fondo', type: 'background', paint: { 'background-color': C.fondo } }] },
      bounds: ENCUADRES.trayecto, minZoom: 9, maxZoom: 15, maxBounds: [[-99.65, 18.95], [-98.6, 19.9]],
      attributionControl: false, dragRotate: false, pitchWithRotate: false, fadeDuration: 0
    });
    mapa.touchZoomRotate.disableRotation();
    mapa.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    mapa.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'INEGI DENUE 2025 · SEMOVI GTFS · © OpenStreetMap' }), 'top-right');
    etiqueta = new maplibregl.Popup({ closeButton: false, closeOnClick: false, maxWidth: '260px', offset: 12, className: 'etiqueta-mouse' });

    const archivos = { limites: 'limites.geojson', transporte: 'transporte.geojson', estaciones: 'estaciones.geojson',
      isocrona: 'isocrona_60min.geojson', malla: 'oportunidades_malla.geojson', lugares: 'lugares.geojson' };
    const datosP = Promise.all(Object.entries(archivos).map(([k, f]) => cargar(f).then((d) => [k, d])))
      .then((pares) => Object.fromEntries(pares));
    const cargado = new Promise((ok) => mapa.on('load', ok));

    return Promise.all([datosP, cargado]).then(([datos]) => {
      metadatos = datos.malla.metadatos || {};
      agregarCapas(datos, C);
      agregarAnclas(datos);
      Object.keys(GRUPOS).forEach((g) => visibles.add(g));
      leyenda(C);
      mapa.on('mousemove', alPasar);
      mapa.on('click', alPasar);                       // en el teléfono: tocar muestra la etiqueta
      mapa.getCanvas().addEventListener('mouseleave', () => etiqueta.remove());
      mapa.on('movestart', () => etiqueta.remove());
      encuadre('trayecto', { duration: 0 });
      return mapa;
    }).catch((err) => {
      console.error('[mapa]', err);
      contenedor.insertAdjacentHTML('beforeend', `<div class="panel" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);z-index:9">
        No se pudo cargar el mapa. Abre el sitio con un servidor local (no con doble clic).<br><span class="nota">${err.message}</span></div>`);
      throw err;
    });
  }

  let resolver;
  const listo = new Promise((r) => { resolver = r; });
  window.Mapa = {
    listo, ENCUADRES, CATEGORIAS,
    iniciar: (id) => iniciar(id).then((m) => { resolver(m); return m; }),
    escena, mostrar, ocultar, categoria, encuadre,
    get mapa() { return mapa; },
    get visibles() { return [...visibles]; }
  };
})();
