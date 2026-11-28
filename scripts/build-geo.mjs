// Preprocesa la geometría de ubigeos en tiempo de build:
//   1. Lee el shapefile distrital de GeoDir (codificación INEI) y normaliza sus atributos.
//   2. Genera 3 niveles (departamento, provincia, distrito) disolviendo por prefijo de ubigeo.
//   3. Calcula la adyacencia (topojson-client.neighbors) y el bbox de cada unidad sobre la
//      geometría SIN simplificar, para que sean lo más exactos posible.
//   4. Escribe dos versiones de cada nivel:
//      - base: simplificada preservando topología, liviana, para la vista general (todo el Perú);
//      - detalle: geometría completa, partida por departamento, que el navegador carga bajo
//        demanda solo para las unidades resaltadas.
// Salida en public/data/:
//   {departamento,provincia,distrito}.geojson   base simplificada
//   detalle/<nivel>/<dd>.geojson                 detalle completo de las unidades del departamento dd
//   indice.json                                  { nivel: { ubigeo: { nombre, ..., bbox, vecinos[] } } }
//   tabla.json                                   filas distritales para la vista de tabla
import fs from 'node:fs/promises';
import path from 'node:path';
import mapshaper from 'mapshaper';
import { feature, neighbors } from 'topojson-client';

const RAIZ = path.resolve(import.meta.dirname, '..');
// Shapefile sin .prj: las coordenadas ya están en lon/lat WGS84.
const ENTRADA = path.join(RAIZ, 'data/geodir/geodir_ubigeo_inei');
// El .dbf no trae .cpg; viene en latin1 (con utf8 las ñ salen como �).
const CODIFICACION_DBF = 'latin1';
const SALIDA = path.join(RAIZ, 'public/data');

// Porcentaje de vértices que se conservan en la versión base, por nivel.
// La fuente tiene ~196 mil vértices; el detalle completo va aparte (detalle/).
const SIMPLIFICACION = { departamento: '3%', provincia: '4%', distrito: '6%' };
const DECIMALES_BASE = 5; // ~1 m
const DECIMALES_DETALLE = 6; // ~0.1 m, la precisión de la fuente

// Correcciones de adyacencia que la geometría no resuelve sola.
// 070105 La Punta y 070101 Callao limitan en tierra, pero en la fuente solo se tocan en un vértice
// (hay una rendija abierta al mar que ni snap ni -clean cierran sin dañar otros bordes).
const VECINOS_EXTRA = [['070105', '070101']];

// Correcciones de nombres de la fuente. GeoDir rotula la provincia 1608 como "Maynas" (igual que
// la 1601), pero es Putumayo: creada en 2014 con distritos que antes eran de Maynas.
const PROVINCIAS_CORREGIDAS = { '1608': 'Putumayo' };

const LARGO = { departamento: 2, provincia: 4, distrito: 6 };

const NIVELES = {
  distrito: [],
  provincia: [
    '-dissolve ubigeo_prov copy-fields=provincia,departamento',
    '-rename-fields ubigeo=ubigeo_prov',
  ],
  departamento: [
    '-dissolve ubigeo_dep copy-fields=departamento',
    '-rename-fields ubigeo=ubigeo_dep',
  ],
};

// `nombre` es el nombre de la propia unidad; los demás campos, sus niveles superiores.
const CAMPOS = {
  distrito: { nombre: 'distrito', extra: ['provincia', 'departamento'] },
  provincia: { nombre: 'provincia', extra: ['departamento'] },
  departamento: { nombre: 'departamento', extra: [] },
};

async function leerFuente() {
  const archivos = {};
  for (const ext of ['shp', 'shx', 'dbf']) {
    archivos[`fuente.${ext}`] = await fs.readFile(`${ENTRADA}.${ext}`);
  }
  const r = await mapshaper.applyCommands(
    `-i fuente.shp encoding=${CODIFICACION_DBF} -o fuente.json format=geojson`,
    archivos,
  );
  return JSON.parse(r['fuente.json'].toString());
}

const numeroONulo = (v) => {
  const n = Number(String(v ?? '').trim());
  return String(v ?? '').trim() !== '' && Number.isFinite(n) ? n : null;
};

/**
 * Adapta los atributos de la fuente (ubigeo, distrito, provincia, departamen) a un esquema propio.
 * Devuelve la colección para la geometría y las filas de la tabla (con población y superficie).
 */
function normalizar(crudo) {
  const vistos = new Set();
  const filas = [];
  const features = crudo.features
    .filter((f) => f.geometry)
    .map((f) => {
      const p = f.properties;
      const ubigeo = String(p.ubigeo).trim().padStart(6, '0');
      if (!/^\d{6}$/.test(ubigeo)) throw new Error(`Ubigeo inválido: ${p.ubigeo}`);
      if (vistos.has(ubigeo)) throw new Error(`Ubigeo duplicado: ${ubigeo}`);
      vistos.add(ubigeo);
      const provincia = PROVINCIAS_CORREGIDAS[ubigeo.slice(0, 4)] ?? p.provincia.trim();
      filas.push({
        ubigeo,
        departamento: p.departamen.trim(),
        provincia,
        distrito: p.distrito.trim(),
        poblacion: numeroONulo(p.poblacion),
        superficie: numeroONulo(p.superficie), // km²
      });
      return {
        type: 'Feature',
        geometry: f.geometry,
        properties: {
          ubigeo,
          ubigeo_prov: ubigeo.slice(0, 4),
          ubigeo_dep: ubigeo.slice(0, 2),
          distrito: p.distrito.trim(),
          provincia,
          departamento: p.departamen.trim(),
        },
      };
    });
  filas.sort((a, b) => a.ubigeo.localeCompare(b.ubigeo));
  return { fc: { type: 'FeatureCollection', features }, filas };
}

const redondeador = (decimales) => {
  const f = 10 ** decimales;
  const r = (c) => (typeof c[0] === 'number' ? c.map((n) => Math.round(n * f) / f) : c.map(r));
  return r;
};
const redondearBase = redondeador(DECIMALES_BASE);
const redondearDetalle = redondeador(DECIMALES_DETALLE);

function bbox(geometria) {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  const recorrer = (c) => {
    if (typeof c[0] === 'number') {
      minX = Math.min(minX, c[0]); minY = Math.min(minY, c[1]);
      maxX = Math.max(maxX, c[0]); maxY = Math.max(maxY, c[1]);
    } else c.forEach(recorrer);
  };
  recorrer(geometria.coordinates);
  return redondearBase([minX, minY, maxX, maxY]);
}

/** Propiedades que viajan en el GeoJSON: solo el ubigeo (el resto está en indice.json). */
function aRasgos(topo, nivel, redondear) {
  const geo = feature(topo, topo.objects[nivel]);
  for (const f of geo.features) {
    f.geometry.coordinates = redondear(f.geometry.coordinates);
    f.properties = { ubigeo: f.properties.ubigeo };
    // MapLibre acepta ids numéricos: el ubigeo sirve como id estable.
    f.id = Number(f.properties.ubigeo);
  }
  return geo;
}

async function procesarNivel(nivel, fc) {
  const { nombre, extra } = CAMPOS[nivel];
  const comando = [
    '-i entrada.json snap',
    ...NIVELES[nivel],
    `-rename-fields nombre=${nombre}`,
    `-filter-fields ${['ubigeo', 'nombre', ...extra].join(',')}`,
    '-clean',
    `-rename-layers ${nivel}`,
    '-o detalle.json format=topojson no-quantization',
    `-simplify dp ${SIMPLIFICACION[nivel]} keep-shapes`,
    '-clean',
    '-o base.json format=topojson quantization=100000',
  ].join(' ');

  const resultado = await mapshaper.applyCommands(comando, { 'entrada.json': fc });
  const topoDetalle = JSON.parse(resultado['detalle.json'].toString());
  const topoBase = JSON.parse(resultado['base.json'].toString());

  // Adyacencia y bbox sobre la geometría completa.
  const geometrias = topoDetalle.objects[nivel].geometries;
  const adyacencia = neighbors(geometrias).map(
    (vs) => new Set(vs.map((j) => geometrias[j].properties.ubigeo)),
  );
  const posicion = new Map(geometrias.map((g, i) => [g.properties.ubigeo, i]));
  for (const par of VECINOS_EXTRA) {
    const [a, b] = par.map((u) => u.slice(0, LARGO[nivel]));
    if (a === b || !posicion.has(a) || !posicion.has(b)) continue;
    adyacencia[posicion.get(a)].add(b);
    adyacencia[posicion.get(b)].add(a);
  }

  const detalle = aRasgos(topoDetalle, nivel, redondearDetalle);
  const indice = {};
  detalle.features.forEach((f, i) => {
    const { ubigeo, ...resto } = geometrias[i].properties;
    indice[ubigeo] = { ...resto, bbox: bbox(f.geometry), vecinos: [...adyacencia[i]].sort() };
  });

  // Detalle partido por departamento (primeros 2 dígitos del ubigeo).
  const porDepartamento = new Map();
  for (const f of detalle.features) {
    const dep = f.properties.ubigeo.slice(0, 2);
    if (!porDepartamento.has(dep)) porDepartamento.set(dep, []);
    porDepartamento.get(dep).push(f);
  }

  return { base: aRasgos(topoBase, nivel, redondearBase), porDepartamento, indice };
}

const kb = async (archivo) => Math.round((await fs.stat(archivo)).size / 1024);

const inicio = Date.now();
const { fc, filas } = normalizar(await leerFuente());
// public/data es generado: se limpia para no dejar archivos de detalle obsoletos.
await fs.rm(SALIDA, { recursive: true, force: true });
await fs.mkdir(SALIDA, { recursive: true });

const indice = {};
for (const nivel of ['departamento', 'provincia', 'distrito']) {
  const { base, porDepartamento, indice: idx } = await procesarNivel(nivel, fc);
  indice[nivel] = idx;

  const archivoBase = path.join(SALIDA, `${nivel}.geojson`);
  await fs.writeFile(archivoBase, JSON.stringify(base));

  const dirDetalle = path.join(SALIDA, 'detalle', nivel);
  await fs.mkdir(dirDetalle, { recursive: true });
  let totalDetalle = 0;
  for (const [dep, features] of porDepartamento) {
    const archivo = path.join(dirDetalle, `${dep}.geojson`);
    await fs.writeFile(archivo, JSON.stringify({ type: 'FeatureCollection', features }));
    totalDetalle += await kb(archivo);
  }
  console.log(
    `  ${nivel.padEnd(12)} ${String(base.features.length).padStart(5)} unidades` +
      `  base ${await kb(archivoBase)} KB  detalle ${totalDetalle} KB en ${porDepartamento.size} archivos`,
  );
}
await fs.writeFile(path.join(SALIDA, 'indice.json'), JSON.stringify(indice));
console.log(`  indice.json ${await kb(path.join(SALIDA, 'indice.json'))} KB`);
await fs.writeFile(path.join(SALIDA, 'tabla.json'), JSON.stringify(filas));
console.log(`  tabla.json  ${await kb(path.join(SALIDA, 'tabla.json'))} KB (${filas.length} filas)`);
console.log(`Geometría lista en public/data (${Date.now() - inicio} ms)`);
