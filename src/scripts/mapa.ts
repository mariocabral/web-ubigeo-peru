import {
  Map as MapaGL,
  NavigationControl,
  setWorkerUrl,
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type StyleSpecification,
} from 'maplibre-gl';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
// MapLibre 6 resuelve su worker relativo al módulo, lo que se rompe al empaquetar con Vite.
// Se emite el worker como asset propio (mismo origen, compatible con la CSP) y se registra explícitamente.
import urlWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { COLORES, opacidades, TRANSPARENCIA_INICIAL, type Opacidades } from '../lib/colores';
import { combinarEstilos } from '../lib/estilos';
import { ControlDeslizador, ControlInterruptor } from './controles';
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
// Dos vistas que comparten fuentes, glyphs y sprite, combinadas en un solo estilo (src/lib/estilos.ts):
//   claro: positron, de bajo contraste, para que resalten los colores propios (por defecto);
//   detallado: liberty, con vegetación, agua, relieve y calles en color.
// Si cambia el proveedor (p. ej. PMTiles propio), actualizar también connect-src en public/_headers.
const ESTILOS_BASE = {
  claro: 'https://tiles.openfreemap.org/styles/positron',
  detallado: 'https://tiles.openfreemap.org/styles/liberty',
} as const;
type Vista = keyof typeof ESTILOS_BASE;
const VISTA_INICIAL: Vista = 'claro';

async function cargarEstilos(): Promise<Record<Vista, StyleSpecification>> {
  const entradas = await Promise.all(
    (Object.entries(ESTILOS_BASE) as [Vista, string][]).map(async ([vista, direccion]) => {
      const r = await fetch(direccion);
      if (!r.ok) throw new Error(`No se pudo cargar el estilo ${vista} (${r.status})`);
      return [vista, (await r.json()) as StyleSpecification] as const;
    }),
  );
  return Object.fromEntries(entradas) as Record<Vista, StyleSpecification>;
}

function colorRelleno(r: Resolucion | null): ExpressionSpecification | string {
  if (!r || !r.consulta) return COLORES.neutro;
  return [
    'case',
    ['in', ['get', 'ubigeo'], ['literal', r.coincidencias]], COLORES.principal,
    ['in', ['get', 'ubigeo'], ['literal', r.vecinos]], COLORES.vecino,
    COLORES.resto,
  ];
}

function opacidadRelleno(r: Resolucion | null, o: Opacidades): ExpressionSpecification | number {
  if (!r || !r.consulta) return o.neutro;
  return [
    'case',
    ['in', ['get', 'ubigeo'], ['literal', r.coincidencias]], o.principal,
    ['in', ['get', 'ubigeo'], ['literal', r.vecinos]], o.vecino,
    o.resto,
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

  const [indice, estilos] = await Promise.all([
    fetch(url('indice.json')).then((r) => r.json() as Promise<Indice>),
    cargarEstilos(),
  ]);
  const { estilo, capas: capasPorVista } = combinarEstilos(estilos, VISTA_INICIAL);

  const mapa = new MapaGL({
    container: 'mapa',
    style: estilo,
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
      paint: { 'fill-color': COLORES.neutro, 'fill-opacity': opacidades(TRANSPARENCIA_INICIAL).neutro },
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
    paint: { 'fill-color': COLORES.neutro, 'fill-opacity': opacidades(TRANSPARENCIA_INICIAL).neutro },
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
  let limitesVisibles = true;
  let vista: Vista = VISTA_INICIAL;
  let transparencia = TRANSPARENCIA_INICIAL;
  let resolucion: Resolucion | null = null;
  let ultimaSolicitud = 0;

  /** Rellenos: solo el nivel activo. Bordes: solo el nivel activo y si el interruptor está encendido. */
  function aplicarVisibilidad() {
    const visible = (si: boolean) => (si ? 'visible' : 'none');
    for (const nivel of NIVELES) {
      const activo = nivel === nivelVisible;
      mapa.setLayoutProperty(`${nivel}-relleno`, 'visibility', visible(activo));
      mapa.setLayoutProperty(`${nivel}-borde`, 'visibility', visible(activo && limitesVisibles));
    }
    mapa.setLayoutProperty('detalle-borde', 'visibility', visible(limitesVisibles));
  }

  /** Cambia el mapa base mostrando las capas de una vista y ocultando las de las demás. */
  function mostrarVista(nueva: Vista) {
    if (nueva === vista) return;
    for (const id of capasPorVista[vista]) mapa.setLayoutProperty(id, 'visibility', 'none');
    for (const id of capasPorVista[nueva]) mapa.setLayoutProperty(id, 'visibility', 'visible');
    vista = nueva;
  }

  /** Opacidad de los rellenos del nivel activo y del detalle según la resolución y la transparencia. */
  function aplicarOpacidad() {
    const o = opacidadRelleno(resolucion, opacidades(transparencia));
    mapa.setPaintProperty(`${nivelVisible}-relleno`, 'fill-opacity', o);
    mapa.setPaintProperty('detalle-relleno', 'fill-opacity', o);
  }

  mapa.addControl(
    new ControlInterruptor('Límites', (encendido) => {
      limitesVisibles = encendido;
      aplicarVisibilidad();
    }, limitesVisibles),
    'top-right',
  );
  mapa.addControl(
    new ControlInterruptor('Vista detallada', (encendido) => {
      mostrarVista(encendido ? 'detallado' : 'claro');
    }, vista === 'detallado'),
    'top-right',
  );
  mapa.addControl(
    new ControlDeslizador('Transparencia', (fraccion) => {
      transparencia = fraccion;
      aplicarOpacidad();
    }, transparencia),
    'top-right',
  );

  /** Aplica a la capa base: colores de la resolución y, opcionalmente, qué unidades ocultar. */
  function pintarBase(r: Resolucion, ocultar: FilterSpecification | null) {
    mapa.setPaintProperty(`${r.nivel}-relleno`, 'fill-color', colorRelleno(r));
    mapa.setPaintProperty(`${r.nivel}-relleno`, 'fill-opacity', opacidadRelleno(r, opacidades(transparencia)));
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
    nivelVisible = nivel;
    aplicarVisibilidad();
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
    resolucion = r;

    if (r.nivel !== nivelVisible) fuenteDetalle.setData(VACIO);
    mostrarNivel(r.nivel);
    pintarBase(r, null);
    mapa.setPaintProperty('detalle-relleno', 'fill-color', colorRelleno(r));
    aplicarOpacidad();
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
