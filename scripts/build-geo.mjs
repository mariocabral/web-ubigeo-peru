// Preprocesa la geometría de ubigeos en tiempo de build:
//   1. Normaliza los atributos del GeoJSON distrital crudo.
//   2. Genera 3 niveles (departamento, provincia, distrito) disolviendo por prefijo de ubigeo.
//   3. Simplifica preservando topología (mapshaper) para que los polígonos vecinos sigan compartiendo bordes.
//   4. Calcula la adyacencia de cada nivel (topojson-client.neighbors) y el bbox de cada unidad.
// Salida en public/data/: {departamento,provincia,distrito}.geojson + indice.json
import fs from 'node:fs/promises';
import path from 'node:path';
import mapshaper from 'mapshaper';
import { feature, neighbors } from 'topojson-client';

const RAIZ = path.resolve(import.meta.dirname, '..');
const ENTRADA = path.join(RAIZ, 'data/raw/peru_distrital.geojson');
const SALIDA = path.join(RAIZ, 'public/data');

// Porcentaje de vértices que se conservan al simplificar, por nivel.
const SIMPLIFICACION = { departamento: '6%', provincia: '12%', distrito: '35%' };
const DECIMALES = 5; // ~1 m de precisión

const NIVELES = {
  distrito: ['-rename-fields nombre=distrito'],
  provincia: [
    '-dissolve ubigeo_prov copy-fields=provincia,departamento',
    '-rename-fields ubigeo=ubigeo_prov,nombre=provincia',
  ],
  departamento: [
    '-dissolve ubigeo_dep copy-fields=departamento',
    '-rename-fields ubigeo=ubigeo_dep,nombre=departamento',
  ],
};

const CAMPOS = {
  distrito: 'ubigeo,nombre,provincia,departamento',
  provincia: 'ubigeo,nombre,departamento',
  departamento: 'ubigeo,nombre',
};

/** Adapta los atributos de la fuente (IDDIST, NOMBDIST, ...) a un esquema propio. */
function normalizar(crudo) {
  const features = crudo.features
    .filter((f) => f.geometry)
    .map((f) => {
      const p = f.properties;
      const ubigeo = String(p.IDDIST).padStart(6, '0');
      if (!/^\d{6}$/.test(ubigeo)) throw new Error(`Ubigeo inválido: ${p.IDDIST}`);
      return {
        type: 'Feature',
        geometry: f.geometry,
        properties: {
          ubigeo,
          ubigeo_prov: ubigeo.slice(0, 4),
          ubigeo_dep: ubigeo.slice(0, 2),
          distrito: p.NOMBDIST,
          provincia: p.NOMBPROV,
          departamento: p.NOMBDEP,
        },
      };
    });
  return { type: 'FeatureCollection', features };
}

const redondear = (n) => Math.round(n * 10 ** DECIMALES) / 10 ** DECIMALES;
function redondearCoords(c) {
  return typeof c[0] === 'number' ? c.map(redondear) : c.map(redondearCoords);
}

function bbox(geometria) {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  const recorrer = (c) => {
    if (typeof c[0] === 'number') {
      minX = Math.min(minX, c[0]); minY = Math.min(minY, c[1]);
      maxX = Math.max(maxX, c[0]); maxY = Math.max(maxY, c[1]);
    } else c.forEach(recorrer);
  };
  recorrer(geometria.coordinates);
  return [minX, minY, maxX, maxY].map(redondear);
}

async function procesarNivel(nivel, fc) {
  const comando = [
    '-i entrada.json snap',
    ...NIVELES[nivel],
    `-filter-fields ${CAMPOS[nivel]}`,
    `-simplify dp ${SIMPLIFICACION[nivel]} keep-shapes`,
    '-clean',
    `-rename-layers ${nivel}`,
    '-o salida.json format=topojson quantization=100000',
  ].join(' ');

  const resultado = await mapshaper.applyCommands(comando, { 'entrada.json': fc });
  const topo = JSON.parse(resultado['salida.json'].toString());
  const objeto = topo.objects[nivel];

  const geometrias = objeto.geometries;
  const adyacencia = neighbors(geometrias);
  const geo = feature(topo, objeto);

  const indice = {};
  geo.features.forEach((f, i) => {
    f.geometry.coordinates = redondearCoords(f.geometry.coordinates);
    const { ubigeo, ...resto } = f.properties;
    indice[ubigeo] = {
      ...resto,
      bbox: bbox(f.geometry),
      vecinos: adyacencia[i].map((j) => geometrias[j].properties.ubigeo).sort(),
    };
  });
  // MapLibre acepta ids numéricos: el ubigeo sirve como id estable.
  geo.features.forEach((f) => { f.id = Number(f.properties.ubigeo); });

  return { geo, indice };
}

const inicio = Date.now();
const fc = normalizar(JSON.parse(await fs.readFile(ENTRADA, 'utf8')));
await fs.mkdir(SALIDA, { recursive: true });

const indice = {};
for (const nivel of ['departamento', 'provincia', 'distrito']) {
  const { geo, indice: idx } = await procesarNivel(nivel, fc);
  indice[nivel] = idx;
  const archivo = path.join(SALIDA, `${nivel}.geojson`);
  await fs.writeFile(archivo, JSON.stringify(geo));
  const kb = Math.round((await fs.stat(archivo)).size / 1024);
  console.log(`  ${nivel.padEnd(12)} ${String(geo.features.length).padStart(5)} unidades  ${kb} KB`);
}
await fs.writeFile(path.join(SALIDA, 'indice.json'), JSON.stringify(indice));
console.log(`Geometría lista en public/data (${Date.now() - inicio} ms)`);
