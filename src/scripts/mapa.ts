import {
  Map as MapaGL,
  NavigationControl,
  setWorkerUrl,
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
} from 'maplibre-gl';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
// MapLibre 6 resuelve su worker relativo al módulo, lo que se rompe al empaquetar con Vite.
// Se emite el worker como asset propio (mismo origen, compatible con la CSP) y se registra explícitamente.
import urlWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { COLORES, OPACIDADES } from '../lib/colores';
import {
  bboxDe,
  departamentosDe,
  resolver,
  type Indice,
  type Nivel,
  type Resolucion,
} from '../lib/ubigeo';

type Rasgo = Feature<Geometry, { ubigeo: string }>;

const NIVELES: Nivel[] = ['departamento', 'provincia', 'distrito'];
const PERU: [number, number, number, number] = [-81.4, -18.4, -68.6, 0.1];
const MAX_RESULTADOS = 12;
const VACIO: FeatureCollection = { type: 'FeatureCollection', features: [] };

setWorkerUrl(urlWorker);

const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');
const url = (archivo: string) => `${base}data/${archivo}`;

// Mapa base: tiles vectoriales de OpenStreetMap servidos por OpenFreeMap (sin API key).
// Estilo claro y de bajo contraste para que resalten los colores propios.
// Si cambia el proveedor (p. ej. PMTiles propio), actualizar también connect-src en public/_headers.
const ESTILO_BASE = 'https://tiles.openfreemap.org/styles/positron';

function colorRelleno(r: Resolucion | null): ExpressionSpecification | string {
  if (!r || !r.consulta) return COLORES.neutro;
  return [
    'case',
    ['in', ['get', 'ubigeo'], ['literal', r.coincidencias]], COLORES.principal,
    ['in', ['get', 'ubigeo'], ['literal', r.vecinos]], COLORES.vecino,
    COLORES.resto,
  ];
}

function opacidadRelleno(r: Resolucion | null): ExpressionSpecification | number {
  if (!r || !r.consulta) return OPACIDADES.neutro;
  return [
    'case',
    ['in', ['get', 'ubigeo'], ['literal', r.coincidencias]], OPACIDADES.principal,
    ['in', ['get', 'ubigeo'], ['literal', r.vecinos]], OPACIDADES.vecino,
    OPACIDADES.resto,
  ];
}

// Geometría completa por nivel y departamento (public/data/detalle/<nivel>/<dd>.geojson).
// Se pide solo para lo resaltado y queda en caché; si falla, se reintenta en la próxima consulta.
const cacheDetalle = new Map<string, Promise<Rasgo[]>>();

function cargarDetalle(nivel: Nivel, departamento: string): Promise<Rasgo[]> {
  const clave = `${nivel}/${departamento}`;
  let pedido = cacheDetalle.get(clave);
  if (!pedido) {
    pedido = fetch(url(`detalle/${clave}.geojson`))
      .then((r) => {
        if (!r.ok) throw new Error(`No se pudo cargar el detalle ${clave} (${r.status})`);
        return r.json() as Promise<FeatureCollection<Geometry, { ubigeo: string }>>;
      })
      .then((fc) => fc.features);
    pedido.catch(() => cacheDetalle.delete(clave));
    cacheDetalle.set(clave, pedido);
  }
  return pedido;
}

/** Filtro que oculta en la capa base las unidades que ya se dibujan con detalle completo. */
function sinResaltados(ubigeos: string[]): FilterSpecification {
  return ['!', ['in', ['get', 'ubigeo'], ['literal', ubigeos]]];
}

export async function iniciarMapa() {
  const input = document.querySelector<HTMLInputElement>('#ubigeo')!;
  const estado = document.querySelector<HTMLElement>('#estado')!;
  const lista = document.querySelector<HTMLUListElement>('#resultados')!;

  const indice: Indice = await fetch(url('indice.json')).then((r) => r.json());

  const mapa = new MapaGL({
    container: 'mapa',
    style: ESTILO_BASE,
    bounds: PERU,
    fitBoundsOptions: { padding: 24 },
    // Atribución obligatoria (© OpenStreetMap / OpenMapTiles): la aportan las fuentes del estilo.
    attributionControl: { compact: true },
    dragRotate: false,
  });
  mapa.addControl(new NavigationControl({ showCompass: false }), 'top-right');
  await mapa.once('load');

  // Las capas propias van debajo de las etiquetas del mapa base, para que los nombres sigan visibles.
  const primeraEtiqueta = mapa.getStyle().layers.find((capa) => capa.type === 'symbol')?.id;

  for (const nivel of NIVELES) {
    mapa.addSource(nivel, { type: 'geojson', data: url(`${nivel}.geojson`) });
    mapa.addLayer({
      id: `${nivel}-relleno`,
      type: 'fill',
      source: nivel,
      layout: { visibility: nivel === 'departamento' ? 'visible' : 'none' },
      paint: { 'fill-color': COLORES.neutro, 'fill-opacity': OPACIDADES.neutro },
    }, primeraEtiqueta);
    mapa.addLayer({
      id: `${nivel}-borde`,
      type: 'line',
      source: nivel,
      layout: { visibility: nivel === 'departamento' ? 'visible' : 'none' },
      paint: {
        'line-color': COLORES.borde,
        'line-opacity': 0.6,
        'line-width': nivel === 'distrito' ? 0.4 : 0.8,
      },
    }, primeraEtiqueta);

  }

  // Unidades resaltadas (coincidencias + vecinos) con su geometría completa, encima de la base.
  mapa.addSource('detalle', { type: 'geojson', data: VACIO });
  mapa.addLayer({
    id: 'detalle-relleno',
    type: 'fill',
    source: 'detalle',
    paint: { 'fill-color': COLORES.neutro, 'fill-opacity': OPACIDADES.neutro },
  }, primeraEtiqueta);
  mapa.addLayer({
    id: 'detalle-borde',
    type: 'line',
    source: 'detalle',
    paint: { 'line-color': COLORES.borde, 'line-opacity': 0.8, 'line-width': 1 },
  }, primeraEtiqueta);
  const fuenteDetalle = mapa.getSource<GeoJSONSource>('detalle')!;

  // Clic en una unidad: completa el input con su ubigeo.
  for (const capa of [...NIVELES.map((n) => `${n}-relleno`), 'detalle-relleno']) {
    mapa.on('click', capa, (e) => {
      const ubigeo = e.features?.[0]?.properties?.ubigeo;
      if (typeof ubigeo === 'string') {
        input.value = ubigeo;
        actualizar();
      }
    });
    mapa.on('mouseenter', capa, () => (mapa.getCanvas().style.cursor = 'pointer'));
    mapa.on('mouseleave', capa, () => (mapa.getCanvas().style.cursor = ''));
  }

  let nivelVisible: Nivel = 'departamento';
  let ultimaSolicitud = 0;

  /** Aplica a la capa base: colores de la resolución y, opcionalmente, qué unidades ocultar. */
  function pintarBase(r: Resolucion, ocultar: FilterSpecification | null) {
    mapa.setPaintProperty(`${r.nivel}-relleno`, 'fill-color', colorRelleno(r));
    mapa.setPaintProperty(`${r.nivel}-relleno`, 'fill-opacity', opacidadRelleno(r));
    mapa.setFilter(`${r.nivel}-relleno`, ocultar);
    mapa.setFilter(`${r.nivel}-borde`, ocultar);
  }

  /**
   * Mientras llega el detalle, lo resaltado se ve con la geometría simplificada de la base.
   * Cuando llega, se dibuja con la geometría completa y se oculta su versión simplificada.
   * Si el usuario siguió escribiendo, la respuesta vieja se descarta.
   */
  async function resaltarConDetalle(r: Resolucion) {
    const solicitud = ++ultimaSolicitud;
    const resaltados = [...r.coincidencias, ...r.vecinos];
    if (resaltados.length === 0) {
      fuenteDetalle.setData(VACIO);
      return;
    }
    try {
      const grupos = await Promise.all(departamentosDe(resaltados).map((d) => cargarDetalle(r.nivel, d)));
      if (solicitud !== ultimaSolicitud) return;
      const buscados = new Set(resaltados);
      const features = grupos.flat().filter((f) => buscados.has(f.properties.ubigeo));
      fuenteDetalle.setData({ type: 'FeatureCollection', features });
      pintarBase(r, sinResaltados(resaltados));
    } catch (err) {
      // Sin detalle, queda la versión simplificada: el mapa sigue siendo usable.
      console.error(err);
    }
  }

  function mostrarNivel(nivel: Nivel) {
    if (nivel === nivelVisible) return;
    for (const capa of ['relleno', 'borde']) {
      mapa.setLayoutProperty(`${nivelVisible}-${capa}`, 'visibility', 'none');
      mapa.setLayoutProperty(`${nivel}-${capa}`, 'visibility', 'visible');
    }
    nivelVisible = nivel;
  }

  function renderPanel(r: Resolucion) {
    lista.replaceChildren();
    if (!r.consulta) {
      estado.textContent = 'Escribe un ubigeo (2, 4 o 6 dígitos).';
      return;
    }
    const n = r.coincidencias.length;
    estado.textContent =
      n === 0
        ? `Sin coincidencias para «${r.consulta}».`
        : `${n} ${r.nivel}${n === 1 ? '' : 's'} · ${r.vecinos.length} vecino${r.vecinos.length === 1 ? '' : 's'}`;

    const unidades = indice[r.nivel];
    for (const u of r.coincidencias.slice(0, MAX_RESULTADOS)) {
      const d = unidades[u];
      const li = document.createElement('li');
      const codigo = document.createElement('code');
      codigo.textContent = u;
      // textContent (no innerHTML): los nombres vienen de datos, nunca se interpretan como HTML.
      li.append(codigo, ` ${[d.nombre, d.provincia, d.departamento].filter(Boolean).join(', ')}`);
      lista.append(li);
    }
    if (n > MAX_RESULTADOS) {
      const li = document.createElement('li');
      li.className = 'mas';
      li.textContent = `… y ${n - MAX_RESULTADOS} más`;
      lista.append(li);
    }
  }

  function actualizar() {
    const r = resolver(input.value, indice);
    if (input.value !== r.consulta) input.value = r.consulta;

    if (r.nivel !== nivelVisible) fuenteDetalle.setData(VACIO);
    mostrarNivel(r.nivel);
    pintarBase(r, null);
    mapa.setPaintProperty('detalle-relleno', 'fill-color', colorRelleno(r));
    mapa.setPaintProperty('detalle-relleno', 'fill-opacity', opacidadRelleno(r));
    void resaltarConDetalle(r);
    renderPanel(r);

    // Encuadra coincidencias + vecinos para dar contexto.
    const caja = bboxDe([...r.coincidencias, ...r.vecinos], indice[r.nivel]);
    mapa.fitBounds(caja ?? PERU, { padding: 48, maxZoom: 12, duration: 400 });

    const params = new URLSearchParams(location.search);
    if (r.consulta) params.set('u', r.consulta); else params.delete('u');
    history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
  }

  input.addEventListener('input', actualizar);
  input.value = new URLSearchParams(location.search).get('u') ?? '';
  actualizar();
  input.focus();
}
