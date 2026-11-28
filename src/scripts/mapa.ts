import {
  Map as MapaGL,
  NavigationControl,
  setWorkerUrl,
  type ExpressionSpecification,
} from 'maplibre-gl';
// MapLibre 6 resuelve su worker relativo al módulo, lo que se rompe al empaquetar con Vite.
// Se emite el worker como asset propio (mismo origen, compatible con la CSP) y se registra explícitamente.
import urlWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { COLORES, OPACIDADES } from '../lib/colores';
import { bboxDe, resolver, type Indice, type Nivel, type Resolucion } from '../lib/ubigeo';

const NIVELES: Nivel[] = ['departamento', 'provincia', 'distrito'];
const PERU: [number, number, number, number] = [-81.4, -18.4, -68.6, 0.1];
const MAX_RESULTADOS = 12;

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

    // Clic en una unidad: completa el input con su ubigeo.
    mapa.on('click', `${nivel}-relleno`, (e) => {
      const ubigeo = e.features?.[0]?.properties?.ubigeo;
      if (typeof ubigeo === 'string') {
        input.value = ubigeo;
        actualizar();
      }
    });
    mapa.on('mouseenter', `${nivel}-relleno`, () => (mapa.getCanvas().style.cursor = 'pointer'));
    mapa.on('mouseleave', `${nivel}-relleno`, () => (mapa.getCanvas().style.cursor = ''));
  }

  let nivelVisible: Nivel = 'departamento';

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

    mostrarNivel(r.nivel);
    mapa.setPaintProperty(`${r.nivel}-relleno`, 'fill-color', colorRelleno(r));
    mapa.setPaintProperty(`${r.nivel}-relleno`, 'fill-opacity', opacidadRelleno(r));
    renderPanel(r);

    // Encuadra coincidencias + vecinos para dar contexto.
    const caja = bboxDe([...r.coincidencias, ...r.vecinos], indice[r.nivel]);
    mapa.fitBounds(caja ?? PERU, { padding: 48, maxZoom: 10, duration: 400 });

    const params = new URLSearchParams(location.search);
    if (r.consulta) params.set('u', r.consulta); else params.delete('u');
    history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
  }

  input.addEventListener('input', actualizar);
  input.value = new URLSearchParams(location.search).get('u') ?? '';
  actualizar();
  input.focus();
}
