"""v2 (2026-12-01): capas simplificadas y ligeras para web.
Uso: python3 hacer_capas_v2.py <carpeta Avisame_Cuando_Llegues> <Sitio_web/mapas>
Requiere que hacer_capas.py ya haya generado oportunidades_malla.geojson y limites.geojson en <Sitio_web/mapas>."""
import json, sys, os, math
from shapely.geometry import shape, mapping, Point
from shapely.ops import transform
from pyproj import Transformer

SRC, OUT = sys.argv[1], sys.argv[2]
A = SRC + '/Agentes/02_QGIS_Analista:'
fw = Transformer.from_crs(4326, 32614, always_xy=True).transform
bw = Transformer.from_crs(32614, 4326, always_xy=True).transform
load = lambda p: json.load(open(p, encoding='utf-8'))

def rnd(o, nd=4):
    if isinstance(o, float): return round(o, nd)
    if isinstance(o, (list, tuple)): return [rnd(x, nd) for x in o]
    if isinstance(o, dict): return {k: rnd(v, nd) for k, v in o.items()}
    return o
def save(name, fc):
    s = json.dumps(rnd(fc), ensure_ascii=False, separators=(',', ':'))
    open(f'{OUT}/{name}', 'w', encoding='utf-8').write(s)
    print(name, len(fc['features']), len(s)//1024, 'KB')
def simp(g, tol):
    return transform(bw, transform(fw, g).simplify(tol, preserve_topology=True))
FC = lambda f, **kw: dict({"type": "FeatureCollection", "features": f}, **kw)

# --- red de transporte (todas las líneas; L3 se resalta en el estilo) ---
lt = load(A + '/experimentos/mapa_transporte/geojson/lineas_transporte.geojson')['features']
red = [{"type": "Feature", "properties": {"sistema": f['properties']['sistema'], "linea": str(f['properties']['linea']),
        "nombre": f['properties']['nombre'], "l3": 1 if (f['properties']['sistema'] == 'Metro' and str(f['properties']['linea']) == '3') else 0},
        "geometry": mapping(simp(shape(f['geometry']), 15))} for f in lt]
save('transporte.geojson', FC(red))

# --- estaciones: una por nombre y lugar (se juntan los sistemas que comparten estación) ---
est = load(A + '/experimentos/mapa_transporte/geojson/estaciones.geojson')['features']
grupos = []
for f in est:
    p = f['properties']; x, y = fw(*f['geometry']['coordinates'][:2])
    for g in grupos:
        if g['nombre'] == p['nombre'] and math.hypot(g['x'] - x, g['y'] - y) < 400:
            g['sis'].add(f"{p['sistema']} {p['lineas']}".strip()); g['l3'] |= (p['sistema'] == 'Metro' and '3' in str(p['lineas']).split(', ')); break
    else:
        grupos.append({"nombre": p['nombre'], "x": x, "y": y, "sis": {f"{p['sistema']} {p['lineas']}".strip()},
                       "l3": p['sistema'] == 'Metro' and '3' in str(p['lineas']).split(', ')})
estf = [{"type": "Feature", "properties": {"nombre": g['nombre'], "lineas": ' · '.join(sorted(g['sis'])), "l3": int(g['l3'])},
         "geometry": {"type": "Point", "coordinates": list(bw(g['x'], g['y']))}} for g in grupos]
save('estaciones.geojson', FC(estf))

# --- malla: solo lo que usa la web (valores + zona), coordenadas a 4 decimales (~10 m) ---
m = load(f'{OUT}/oportunidades_malla.geojson')
md = m['metadatos']
zonas = sorted({f['properties']['zona'] for f in m['features']})
def p95(k):
    v = sorted(f['properties'][k] for f in m['features'] if f['properties'][k] > 0)
    return v[int(len(v) * .95)]
tope = {k: p95(k) for k in ('empleos', 'escuelas', 'salud', 'cultura')}
feats = [{"type": "Feature", "properties": {"e": f['properties']['empleos'], "es": f['properties']['escuelas'], "sa": f['properties']['salud'],
          "cu": f['properties']['cultura'], "z": zonas.index(f['properties']['zona'])}, "geometry": f['geometry']} for f in m['features']]
save('oportunidades_malla.geojson', FC(feats, metadatos={"zonas": zonas, "tope_p95": tope, "separacion_m": md['separacion_m'],
     "total_empleos": md['total_empleos'], "pct_empleo_60_union": md['pct_empleo_60_union'], "fuente": md['fuente'],
     "campos": {"e": "empleos estimados", "es": "escuelas", "sa": "salud y asistencia", "cu": "cultura y deporte", "z": "índice en zonas"}}))

# --- límites, isócrona, colonias y lugares: solo menos decimales ---
for n in ('limites.geojson', 'isocrona_60min.geojson', 'colonias_origen.geojson', 'lugares.geojson'):
    d = load(f'{OUT}/{n}'); save(n, d)
