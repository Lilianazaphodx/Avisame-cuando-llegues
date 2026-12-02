"""
hacer_capas_isocronas.py · Agente 3 (Cartógrafo web) · 2026-12-02
Prepara las capas del mapa de tiempo (escena 03) a partir de las salidas del
Agente 2 en Agentes/02_QGIS_Analista:/Mapa_de_ISOCRONAS/.

  python3 hacer_capas_isocronas.py <carpeta Mapa_de_ISOCRONAS> <carpeta Sitio_web/mapas>

Genera / actualiza en mapas/:
  isocronas/Cxx.geojson   anillos de 15 min (solo acceso "combi", el calibrado con la EOD)
                          por colonia + el contorno de 60 min de cada colonia
  destinos.geojson        20 zonas de trabajo/estudio con el tiempo desde cada colonia
  colonias_origen.geojson se le agregan campos (nombre con acentos, punto de salida,
                          t_min, destinos_90min y el "dato" vacío para la autora)
Requiere: shapely
"""
import csv, json, sys
from pathlib import Path
from shapely.geometry import shape, mapping
from shapely.ops import unary_union

ent, sal = Path(sys.argv[1]), Path(sys.argv[2])
TOL = 0.0007          # ≈70 m: invisible a la escala del mapa (bandas de 15 min ≈ kilómetros)
DEC = 4               # ≈11 m

# Los nombres vienen sin acentos desde el DENUE: versión para mostrar
NOMBRES = {
    'Ciudad Cuauhtemoc': 'Ciudad Cuauhtémoc', 'Jardines De Morelos': 'Jardines de Morelos',
    'Granjas Valle De Guadalupe': 'Granjas Valle de Guadalupe', 'Las Americas': 'Las Américas',
    'Guadalupe Victoria': 'Guadalupe Victoria', 'Cd Azteca': 'Ciudad Azteca', 'San Agustin': 'San Agustín',
    'Santa Clara Coatitla': 'Santa Clara Coatitla', 'Rio De Luz': 'Río de Luz', 'Hank Gonzalez': 'Hank González',
    'Luis Donaldo Colosio': 'Luis Donaldo Colosio', 'Jardines De Cerro Gordo': 'Jardines de Cerro Gordo',
    'Valle De Aragon Tercera Seccion': 'Valle de Aragón 3.ª Sección', 'Emiliano Zapata': 'Emiliano Zapata',
    'Miguel Hidalgo': 'Miguel Hidalgo', 'Jardines De Santa Clara': 'Jardines de Santa Clara',
    'Tablas Del Pozo': 'Tablas del Pozo', 'Ejidos De San Cristobal': 'Ejidos de San Cristóbal',
    'El Chamizal': 'El Chamizal', 'Los Bordos': 'Los Bordos'}


def redondear(o):
    if isinstance(o, float):
        return round(o, DEC)
    if isinstance(o, (list, tuple)):
        return [redondear(x) for x in o]
    return o


def geom(g):
    g = g.simplify(TOL, preserve_topology=True).buffer(0)
    m = mapping(g)
    return {'type': m['type'], 'coordinates': redondear(m['coordinates'])}


def escribir(nombre, fc):
    (sal / nombre).write_text(json.dumps(fc, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(nombre, round((sal / nombre).stat().st_size / 1024), 'KB')


# 1 · isócronas
iso = json.loads((ent / 'isocronas.geojson').read_text(encoding='utf-8'))
bandas = [f for f in iso['features'] if f['properties']['acceso'] == 'combi']
salida = []
for oid in sorted({f['properties']['origen_id'] for f in bandas}):
    propias = sorted((f for f in bandas if f['properties']['origen_id'] == oid), key=lambda f: f['properties']['t_max'])
    for f in propias:
        p = f['properties']
        salida.append({'type': 'Feature', 'properties': {'o': oid, 't': p['t_max']}, 'geometry': geom(shape(f['geometry']))})
    c60 = unary_union([shape(f['geometry']).buffer(0) for f in propias if f['properties']['t_max'] <= 60])
    if not c60.is_empty:
        salida.append({'type': 'Feature', 'properties': {'o': oid, 'c60': 1}, 'geometry': geom(c60.buffer(0.0003).buffer(-0.0003))})
# un archivo por colonia: el navegador solo baja la que se elige en el menú (≈100 KB)
(sal / 'isocronas').mkdir(exist_ok=True)
META = {'horario': 'Día laborable, salida 6:30–7:30', 'acceso': 'Combi o caminata hasta la estación (aproximado) + transporte público',
        'bandas_min': 15, 'fuente': 'Modelo de isócronas del Agente 2 (r5py: GTFS CDMX 2025, OSM, combi aproximada)'}
for oid in sorted({f['properties']['o'] for f in salida}):
    escribir(f'isocronas/{oid}.geojson', {'type': 'FeatureCollection', 'metadatos': META,
             'features': [f for f in salida if f['properties']['o'] == oid]})

# 2 · destinos con el tiempo desde cada colonia
tiempos = {}
with open(ent / 'tiempos_colonia_destino.csv', encoding='utf-8') as fh:
    for r in csv.DictReader(fh):
        if r['horario'] == 'dia' and r['acceso'] == 'combi':
            tiempos.setdefault(r['destino_id'], {})[r['colonia_id']] = round(float(r['minutos']))
des = json.loads((ent / 'destinos.geojson').read_text(encoding='utf-8'))
escribir('destinos.geojson', {'type': 'FeatureCollection', 'features': [{
    'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': redondear(f['geometry']['coordinates'][:2])},
    'properties': dict({'id': f['properties']['id'], 'nombre': f['properties']['nombre'], 'tipo': f['properties']['tipo']},
                       **tiempos.get(f['properties']['id'], {}))} for f in des['features']]})

# 3 · colonias de origen: se conservan geometría y pct_empleo_60 del sitio y se agregan campos
puntos = {f['properties']['id']: f['geometry']['coordinates'][:2]
          for f in json.loads((ent / 'colonias_origen_puntos.geojson').read_text(encoding='utf-8'))['features']}
fuente = {f['properties']['colonia']: f['properties']
          for f in json.loads((ent / 'colonias_origen.geojson').read_text(encoding='utf-8'))['features']}
col = json.loads((sal / 'colonias_origen.geojson').read_text(encoding='utf-8'))
for f in col['features']:
    p, q = f['properties'], fuente[f['properties']['colonia']]
    p.update({'id': q['id'], 'nombre': NOMBRES.get(p['colonia'], p['colonia']), 'rango_pob': q['rango_pob'],
              't_min': q['t_min'], 'destinos_90min': q['destinos_90min'], 'salida': redondear(puntos[q['id']])})
    p.setdefault('dato', None)        # ← dato pendiente: la autora lo dará después (número o texto)
col['features'].sort(key=lambda f: f['properties']['rango_pob'])
escribir('colonias_origen.geojson', col)
