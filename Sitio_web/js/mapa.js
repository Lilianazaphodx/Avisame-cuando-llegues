/* ==========================================================================
   mapa.js · Avísame cuando llegues · v4 (2026-12-02)
   Crea el mapa (MapLibre GL) y sabe prender/apagar capas, cambiar la categoría
   del mapa de calor y moverse a un encuadre. No escucha el scroll: eso lo hace
   scrollytelling.js, que solo llama a Mapa.escena({...}).

   Uso desde otros archivos:
     await Mapa.listo;
     Mapa.escena({ capas:['limites','transporte','ecatepec','oportunidades'],
                   encuadre:'trayecto', categoria:'empleo' });
     Mapa.categoria('escuelas');      // empleo | escuelas | salud | cultura
     Mapa.mostrar('transporte'); Mapa.ocultar('transporte');
     Mapa.encuadre('ecatepec');       // o [[oeste,sur],[este,norte]]

   v4 (2026-12-02): segundo mapa, "Tiempo" (escena 03): isócronas de 15 min
   desde la colonia elegida en el menú (20 colonias más pobladas de Ecatepec),
   contorno de 60 min, zonas de trabajo/estudio con su tiempo de viaje.
     Mapa.escena({ capas:['limites','transporte','ecatepec','isocronas','origen','destinos'],
                   encuadre:'tiempo', origen:'C01' });
     Mapa.origen('C08');               // cambia la colonia de salida
     Mapa.colonias                     // las 20 colonias (para llenar el menú)
   v3 (2026-12-01): una sola iconografía para toda la red (líneas naranjas,
   estaciones iguales); sin isócrona de 60 min (irá en otro mapa).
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
    centro:   [[-99.21, 19.38], [-99.10, 19.47]],
    tiempo:   [[-99.22, 19.30], [-98.95, 19.74]]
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
    transporte:    ['transporte-borde', 'transporte', 'estaciones'],
    ecatepec:      ['ecatepec-borde'],
    oportunidades: ['calor', 'calor-zona'],
    isocronas:     ['iso-relleno', 'iso-borde', 'iso-60'],
    origen:        ['origen-borde'],
    destinos:      ['destinos']
  };
  const GRUPOS_HTML = { ecatepec: [], transporte: [], origen: [] };

  // Isócronas: bandas de 15 min. Opacidad graduada: lo cercano oscuro, lo lejano tenue ("la ciudad que se encoge")
  const BANDAS = [15, 30, 45, 60, 75, 90, 105, 120, 135, 150];
  const opacidadBanda = (t) => 0.82 - (t - 15) / 135 * 0.6;   // 15 min → 0.82 · 150 min → 0.22
  const textoBanda = (t) => `${t - 15}–${t} min`;

  const nf = new Intl.NumberFormat('es-MX');
  let mapa, contenedor, metadatos = {}, categoriaActual = 'empleo', etiqueta;
  let colonias = [], origenActual = null, origenCargado = null, modoLeyenda = 'calor';
  const cacheIso = {};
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
      foco: token('--map-zona-foco'), red: token('--map-red-transporte'), tinta: token('--p-tinta'), luz: token('--p-luz'),
      seq: [1, 2, 3, 4, 5].map((i) => token('--data-seq-' + i))
    };
  }
  // color de cada banda: rampa secuencial del design system (modo día), oscuro al centro
  function colorBanda(C) {
    return ['interpolate', ['linear'], ['get', 't'], 15, C.seq[4], 45, C.seq[3], 90, C.seq[2], 150, C.seq[1]];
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
      malla: datos.malla, colonias: datos.colonias, destinos: datos.destinos,
      isocronas: { type: 'FeatureCollection', features: [] } }).forEach(([id, d]) => mapa.addSource(id, { type: 'geojson', data: d }));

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
      // isócronas (debajo de límites, red y etiquetas: el territorio se sigue leyendo)
      { id: 'iso-relleno', type: 'fill', source: 'isocronas', filter: ['has', 't'],
        paint: { 'fill-color': colorBanda(C), 'fill-opacity': ['interpolate', ['linear'], ['get', 't'], 15, opacidadBanda(15), 150, opacidadBanda(150)] } },
      { id: 'iso-borde', type: 'line', source: 'isocronas', filter: ['has', 't'],
        paint: { 'line-color': C.luz, 'line-width': 0.6, 'line-opacity': 0.55 } },
      { id: 'limites', type: 'line', source: 'limites', filter: ['==', ['get', 'entidad'], 'CDMX'],
        paint: { 'line-color': C.limite, 'line-width': 0.8, 'line-opacity': 0.7, 'line-dasharray': [3, 2] } },
      { id: 'ecatepec-borde', type: 'line', source: 'limites', filter: ['==', ['get', 'entidad'], 'Edomex'],
        paint: { 'line-color': C.foco, 'line-width': 2.5 } },
      // contorno de 60 min de la colonia elegida (línea punteada tinta) y la colonia de salida
      { id: 'iso-60', type: 'line', source: 'isocronas', filter: ['has', 'c60'], layout: { 'line-join': 'round' },
        paint: { 'line-color': C.luz, 'line-width': 2.2, 'line-dasharray': [2, 1.5] } },
      { id: 'origen-borde', type: 'line', source: 'colonias', filter: ['==', ['get', 'id'], ''],
        paint: { 'line-color': C.tinta, 'line-width': 3 } },
      // red de transporte: una sola iconografía (todas las líneas en naranja con borde tinta, estaciones iguales)
      { id: 'transporte-borde', type: 'line', source: 'transporte', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': C.tinta, 'line-width': lineaAncho(3, 5.5), 'line-opacity': 0.9 } },
      { id: 'transporte', type: 'line', source: 'transporte', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': C.red, 'line-width': lineaAncho(1.6, 3.2) } },
      { id: 'estaciones', type: 'circle', source: 'estaciones', minzoom: 11.5,
        paint: { 'circle-radius': lineaAncho(2.2, 4.5), 'circle-color': C.luz, 'circle-stroke-color': C.tinta, 'circle-stroke-width': 1.5 } },
      // centros de trabajo (tinta) y de estudio (claro con borde tinta); nombre y minutos al pasar el mouse
      { id: 'destinos', type: 'circle', source: 'destinos',
        paint: { 'circle-radius': lineaAncho(6, 9),
          'circle-color': ['match', ['get', 'tipo'], 'estudio', C.luz, C.tinta],
          'circle-stroke-color': ['match', ['get', 'tipo'], 'estudio', C.tinta, C.luz], 'circle-stroke-width': 2.5 } }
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
    marcador('<div class="sello">Indios Verdes</div>', iv.geometry.coordinates, 'left', 'transporte', [10, 4]);
  }

  /* ---------- etiqueta al pasar el mouse ---------- */
  const ORDEN = ['destinos', 'estaciones', 'transporte', 'calor-zona', 'iso-relleno', 'limites-zona'];
  const nombreColonia = (id) => (colonias.find((c) => c.id === id) || {}).nombre || '';
  const minutosTxt = (m) => m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
  function textoEtiqueta(f) {
    const p = f.properties, id = f.layer.id;
    if (id === 'estaciones') return `<div class="pop"><h4>${p.nombre}</h4><div class="nota">${p.lineas}</div></div>`;
    if (id === 'transporte') return `<div class="pop"><h4>${p.sistema} ${p.linea}</h4><div class="nota">${p.nombre}</div></div>`;
    if (id === 'calor-zona') {
      const c = CATEGORIAS[categoriaActual], zona = (metadatos.zonas || [])[p.z] || '';
      const v = p[c.campo];
      const fila = (t, x) => `<dt>${t}</dt><dd>${nf.format(x)}</dd>`;
      return `<div class="pop"><h4>${zona}</h4>
        <div class="grande">${categoriaActual === 'empleo' ? '≈ ' : ''}${nf.format(v)} <small>${c.unidad}</small></div>
        <dl>${categoriaActual !== 'empleo' ? fila('Empleos (aprox.)', p.e) : ''}${fila('Escuelas', p.es)}${fila('Salud', p.sa)}${fila('Cultura y deporte', p.cu)}</dl>
        <div class="nota" style="margin-top:6px">Zona de ≈${metadatos.separacion_m || 520} m</div></div>`;
    }
    if (id === 'destinos') {
      const m = p[origenActual];
      return `<div class="pop"><h4>${p.nombre}</h4><div class="nota">Centro de ${p.tipo}</div>
        ${m != null ? `<div class="grande">${minutosTxt(m)}</div><div class="nota">desde ${nombreColonia(origenActual)}</div>` : ''}</div>`;
    }
    if (id === 'iso-relleno') {
      return `<div class="pop"><h4>${f.alcaldia || 'Zona'}</h4><div class="grande">${textoBanda(p.t)}</div>
        <div class="nota">en transporte público desde ${nombreColonia(origenActual)}</div></div>`;
    }
    if (id === 'limites-zona') {
      const iso = visibles.has('isocronas') ? `<div class="nota">a más de 2 h 30 min desde ${nombreColonia(origenActual)}</div>` : '';
      return `<div class="pop"><h4>${p.nombre}</h4>${iso}</div>`;
    }
    return '';
  }
  function alPasar(e) {
    const capas = ORDEN.filter((id) => mapa.getLayer(id) && mapa.getLayoutProperty(id, 'visibility') !== 'none');
    const todas = mapa.queryRenderedFeatures([[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]], { layers: capas })
      .sort((a, b) => ORDEN.indexOf(a.layer.id) - ORDEN.indexOf(b.layer.id));
    const f = todas[0];
    if (f && f.layer.id === 'iso-relleno') {          // la banda dice también en qué alcaldía estás
      const a = todas.find((x) => x.layer.id === 'limites-zona');
      f.alcaldia = a && a.properties.nombre;
    }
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
    if (modoLeyenda === 'isocronas') return leyendaIsocronas(el, C);
    const cat = CATEGORIAS[categoriaActual];
    el.innerHTML = `
      <summary>Leyenda</summary>
      <div class="titulo">${cat.titulo}</div>
      <div class="rampa-calor" style="background:linear-gradient(90deg,${rgba(C.seq[0], 0.4)},${C.seq[1]},${C.seq[2]},${C.seq[3]})"></div>
      <div class="cortes"><span>menos</span><span>más</span></div>
      <ul>
        <li><i style="height:0;border-top:2.5px solid ${C.foco}"></i>Ecatepec</li>
        <li><i style="height:4px;background:${C.red}"></i>Metro, Metrobús, Mexibús y cables</li>
        <li><i style="width:12px;height:12px;margin:0 7px;border-radius:50%;background:${C.luz};border:2px solid ${C.red}"></i>Estación</li>
      </ul>
      <div class="fuente">Pasa el mouse (o toca) para ver nombres y cifras. Fuente: INEGI, DENUE 2025 · SEMOVI GTFS · © OpenStreetMap</div>`;
  }

  function leyendaIsocronas(el, C) {
    const sw = (t) => `<span style="background:${rgba(colorPlano(C, t), opacidadBanda(t))}"></span>`;
    el.innerHTML = `
      <summary>Leyenda</summary>
      <div class="titulo">Tiempo de viaje desde ${nombreColonia(origenActual) || 'la colonia'}</div>
      <div class="rampa-bandas">${BANDAS.map(sw).join('')}</div>
      <div class="cortes"><span>0</span><span>1 h</span><span>2 h 30</span></div>
      <ul>
        <li><i style="height:0;border-top:2px dashed ${C.luz}"></i>Hasta 60 min</li>
        <li><i style="height:12px;border:3px solid ${C.tinta};box-shadow:0 0 0 1px ${C.luz};background:${rgba(C.seq[4], 0.8)}"></i>Colonia de salida</li>
        <li><i style="width:14px;height:14px;margin:0 6px;border-radius:50%;background:${C.tinta};border:2.5px solid ${C.luz}"></i>Centro de trabajo</li>
        <li><i style="width:14px;height:14px;margin:0 6px;border-radius:50%;background:${C.luz};border:2.5px solid ${C.vapor || '#9AA2AE'}"></i>Centro de estudio</li>
        <li><i style="height:0;border-top:2.5px solid ${C.foco}"></i>Ecatepec</li>
      </ul>
      <div class="fuente">Transporte público y combi, día laborable, salida 6:30–7:30. Tiempos modelados. Pasa el mouse (o toca) para ver nombres y minutos. Fuente: SEMOVI GTFS · INEGI · © OpenStreetMap</div>`;
  }
  // el mismo color que pinta MapLibre, para la leyenda
  function colorPlano(C, t) {
    const pasos = [[15, C.seq[4]], [45, C.seq[3]], [90, C.seq[2]], [150, C.seq[1]]];
    const hx = (h) => [0, 2, 4].map((i) => parseInt(h.replace('#', '').slice(i, i + 2), 16));
    for (let i = 1; i < pasos.length; i++) {
      if (t <= pasos[i][0]) {
        const [t0, c0] = pasos[i - 1], [t1, c1] = pasos[i], k = (t - t0) / (t1 - t0);
        const a = hx(c0), b = hx(c1);
        return '#' + a.map((v, j) => Math.round(v + (b[j] - v) * k).toString(16).padStart(2, '0')).join('');
      }
    }
    return C.seq[1];
  }

  /* ---------- origen (colonia de salida) ---------- */
  function origen(id) {
    const c = colonias.find((x) => x.id === id);
    if (!c) return Promise.resolve();
    origenActual = id;
    mapa.setFilter('origen-borde', ['==', ['get', 'id'], id]);
    GRUPOS_HTML.origen.forEach((m) => m.remove());
    GRUPOS_HTML.origen.length = 0;
    marcador(`<div class="sello salida">Sale de ${c.nombre}</div>`, c.salida, 'bottom', 'origen', [0, -8]);
    marcador('<div class="estacion salida"></div>', c.salida, 'center', 'origen');
    if (!visibles.has('origen')) GRUPOS_HTML.origen.forEach((x) => { x.getElement().style.display = 'none'; });
    etiqueta && etiqueta.remove();
    if (modoLeyenda === 'isocronas') leyenda(colores());
    contenedor.dispatchEvent(new CustomEvent('mapa:origen', { detail: c }));
    if (!visibles.has('isocronas')) return Promise.resolve(c);   // se baja al prender el grupo
    return cargarIsocronas(id).then(() => c);
  }
  function cargarIsocronas(id) {
    if (origenCargado === id) return Promise.resolve();
    const p = cacheIso[id] || (cacheIso[id] = cargar('isocronas/' + id + '.geojson'));
    return p.then((d) => {
      if (origenActual !== id) return;                       // el usuario ya eligió otra
      mapa.getSource('isocronas').setData(d);
      origenCargado = id;
    });
  }

  /* ---------- API pública ---------- */
  function fijarVisibilidad(grupo, ver) {
    (GRUPOS[grupo] || []).forEach((id) => mapa.getLayer(id) && mapa.setLayoutProperty(id, 'visibility', ver ? 'visible' : 'none'));
    (GRUPOS_HTML[grupo] || []).forEach((m) => { m.getElement().style.display = ver ? '' : 'none'; });
    ver ? visibles.add(grupo) : visibles.delete(grupo);
    if (grupo === 'isocronas' && ver && origenActual) cargarIsocronas(origenActual);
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
    if (cfg.capas) {
      Object.keys(Object.assign({}, GRUPOS, GRUPOS_HTML)).forEach((g) => fijarVisibilidad(g, cfg.capas.includes(g)));
      const modo = cfg.capas.includes('isocronas') ? 'isocronas' : 'calor';
      if (modo !== modoLeyenda) { modoLeyenda = modo; leyenda(colores()); }
    }
    if (cfg.origen) origen(cfg.origen);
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
      malla: 'oportunidades_malla.geojson', lugares: 'lugares.geojson',
      colonias: 'colonias_origen.geojson', destinos: 'destinos.geojson' };
    const datosP = Promise.all(Object.entries(archivos).map(([k, f]) => cargar(f).then((d) => [k, d])))
      .then((pares) => Object.fromEntries(pares));
    const cargado = new Promise((ok) => mapa.on('load', ok));

    return Promise.all([datosP, cargado]).then(([datos]) => {
      metadatos = datos.malla.metadatos || {};
      agregarCapas(datos, C);
      agregarAnclas(datos);
      colonias = datos.colonias.features.map((f) => f.properties).sort((a, b) => a.rango_pob - b.rango_pob);
      ['limites', 'transporte', 'ecatepec', 'oportunidades'].forEach((g) => visibles.add(g));
      ['isocronas', 'origen', 'destinos'].forEach((g) => GRUPOS[g].forEach((id) => mapa.setLayoutProperty(id, 'visibility', 'none')));
      origen(colonias[0].id);                          // la más poblada, hasta que se elija otra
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
    escena, mostrar, ocultar, categoria, encuadre, origen,
    get mapa() { return mapa; },
    get colonias() { return colonias; },
    get origenActual() { return origenActual; },
    get visibles() { return [...visibles]; }
  };
})();
