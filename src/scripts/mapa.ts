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
import {
  candidatosPorBbox,
  contienePunto,
  formatearPunto,
  leerCoordenadas,
  PERU,
  type Punto,
} from '../lib/coordenadas';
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
const MAX_RESULTADOS = 12;
const VACIO: FeatureCollection = { type: 'FeatureCollection', features: [] };
const ESPERA_COORDENADAS_MS = 450;

type Modo = 'ubigeo' | 'coordenadas';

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
  const inputCoordenadas = document.querySelector<HTMLInputElement>('#coordenadas')!;
  const campoUbigeo = document.querySelector<HTMLElement>('#campo-ubigeo')!;
  const campoCoordenadas = document.querySelector<HTMLElement>('#campo-coordenadas')!;
  const radiosModo = [...document.querySelectorAll<HTMLInputElement>('input[name="modo"]')];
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

  // Punto de la búsqueda por coordenadas, encima de todo (también de las etiquetas).
  mapa.addSource('punto', { type: 'geojson', data: VACIO });
  mapa.addLayer({
    id: 'punto',
    type: 'circle',
    source: 'punto',
    paint: {
      'circle-radius': 6,
      'circle-color': COLORES.punto,
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2,
    },
  });
  const fuentePunto = mapa.getSource<GeoJSONSource>('punto')!;

  // Clic en el mapa. Modo ubigeo: completa el input con el ubigeo de la unidad.
  // Modo coordenadas: busca el punto clicado.
  for (const capa of [...NIVELES.map((n) => `${n}-relleno`), 'detalle-relleno']) {
    mapa.on('click', capa, (e) => {
      if (modo !== 'ubigeo') return;
      const ubigeo = e.features?.[0]?.properties?.ubigeo;
      if (typeof ubigeo === 'string') {
        input.value = ubigeo;
        actualizar();
      }
    });
    mapa.on('mouseenter', capa, () => {
      if (modo === 'ubigeo') mapa.getCanvas().style.cursor = 'pointer';
    });
    mapa.on('mouseleave', capa, () => {
      if (modo === 'ubigeo') mapa.getCanvas().style.cursor = '';
    });
  }
  mapa.on('click', (e) => {
    if (modo !== 'coordenadas') return;
    const punto = { lat: e.lngLat.lat, lon: e.lngLat.lng };
    inputCoordenadas.value = formatearPunto(punto);
    void buscarCoordenadas({ encuadrar: false });
  });

  let nivelVisible: Nivel = 'departamento';
  let limitesVisibles = true;
  let vista: Vista = VISTA_INICIAL;
  let transparencia = TRANSPARENCIA_INICIAL;
  let resolucion: Resolucion | null = null;
  let ultimaSolicitud = 0;
  let modo: Modo = 'ubigeo';
  let ultimaUbicacion = 0;
  let esperaCoordenadas: ReturnType<typeof setTimeout> | undefined;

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

  /** Resalta la consulta (coincidencias + vecinos) igual que la búsqueda por ubigeo. */
  function resaltar(consulta: string, encuadrar = true): Resolucion {
    const r = resolver(consulta, indice);
    resolucion = r;

    if (r.nivel !== nivelVisible) fuenteDetalle.setData(VACIO);
    mostrarNivel(r.nivel);
    pintarBase(r, null);
    mapa.setPaintProperty('detalle-relleno', 'fill-color', colorRelleno(r));
    aplicarOpacidad();
    void resaltarConDetalle(r);

    // Encuadra coincidencias + vecinos para dar contexto.
    if (encuadrar) {
      const caja = bboxDe([...r.coincidencias, ...r.vecinos], indice[r.nivel]);
      mapa.fitBounds(caja ?? PERU, { padding: 48, maxZoom: 12, duration: 400 });
    }
    return r;
  }

  /** Deja en la URL solo el parámetro del modo activo: ?u=<ubigeo> o ?c=<lat>,<lon>. */
  function guardarEnUrl(clave: 'u' | 'c', valor: string) {
    const params = new URLSearchParams(location.search);
    params.delete('u');
    params.delete('c');
    if (valor) params.set(clave, valor);
    history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
  }

  function actualizar() {
    const r = resaltar(input.value);
    if (input.value !== r.consulta) input.value = r.consulta;
    renderPanel(r);
    guardarEnUrl('u', r.consulta);
  }

  /** Distrito que contiene al punto, probando la geometría completa solo de los candidatos por bbox. */
  async function distritoEn(punto: Punto): Promise<string | null> {
    const candidatos = candidatosPorBbox(punto, indice.distrito);
    if (candidatos.length === 0) return null;
    const grupos = await Promise.all(departamentosDe(candidatos).map((d) => cargarDetalle('distrito', d)));
    const buscados = new Set(candidatos);
    const rasgo = grupos.flat().find((f) => buscados.has(f.properties.ubigeo) && contienePunto(f.geometry, punto));
    return rasgo?.properties.ubigeo ?? null;
  }

  function mostrarPunto(punto: Punto | null) {
    fuentePunto.setData(
      punto
        ? { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [punto.lon, punto.lat] } }
        : VACIO,
    );
  }

  /** Panel de la búsqueda por coordenadas: el punto y la jerarquía del distrito que lo contiene. */
  function renderUbicacion(punto: Punto, ubigeo: string, r: Resolucion, invertido: boolean) {
    const d = indice.distrito[ubigeo];
    const vecinos = `${r.vecinos.length} distrito${r.vecinos.length === 1 ? '' : 's'} vecino${r.vecinos.length === 1 ? '' : 's'}`;
    estado.textContent =
      `${formatearPunto(punto)} está en el distrito ${d.nombre} · ${vecinos}` +
      (invertido ? ' (se corrigió el orden: primero latitud, luego longitud)' : '');

    lista.replaceChildren();
    const niveles: [string, string, string][] = [
      ['Departamento', ubigeo.slice(0, 2), indice.departamento[ubigeo.slice(0, 2)]?.nombre ?? ''],
      ['Provincia', ubigeo.slice(0, 4), indice.provincia[ubigeo.slice(0, 4)]?.nombre ?? ''],
      ['Distrito', ubigeo, d.nombre],
    ];
    for (const [nivel, codigo, nombre] of niveles) {
      const li = document.createElement('li');
      const etiqueta = document.createElement('span');
      etiqueta.className = 'nivel';
      etiqueta.textContent = nivel;
      const c = document.createElement('code');
      c.textContent = codigo;
      // textContent (no innerHTML): los nombres vienen de datos.
      li.append(etiqueta, c, ` ${nombre}`);
      lista.append(li);
    }
  }

  /** Sin distrito resaltado: limpia el mapa y deja un mensaje (y el punto, si lo hay). */
  function sinUbicacion(mensaje: string, punto: Punto | null) {
    resaltar('', false);
    lista.replaceChildren();
    estado.textContent = mensaje;
    mostrarPunto(punto);
  }

  async function buscarCoordenadas({ encuadrar = true } = {}) {
    clearTimeout(esperaCoordenadas);
    const solicitud = ++ultimaUbicacion;
    const lectura = leerCoordenadas(inputCoordenadas.value);
    guardarEnUrl('c', lectura.ok ? `${lectura.punto.lat},${lectura.punto.lon}` : '');

    if (!lectura.ok) {
      sinUbicacion(lectura.error || 'Escribe latitud y longitud, o haz clic en el mapa.', null);
      return;
    }
    const { punto, invertido } = lectura;
    mostrarPunto(punto);
    estado.textContent = `Buscando el distrito de ${formatearPunto(punto)}…`;

    let ubigeo: string | null;
    try {
      ubigeo = await distritoEn(punto);
    } catch (err) {
      console.error(err);
      if (solicitud === ultimaUbicacion) sinUbicacion('No se pudo cargar la geometría de los distritos.', punto);
      return;
    }
    if (solicitud !== ultimaUbicacion || modo !== 'coordenadas') return;

    if (!ubigeo) {
      sinUbicacion(`${formatearPunto(punto)} no cae en ningún distrito (¿mar o lago?).`, punto);
      if (encuadrar) mapa.flyTo({ center: [punto.lon, punto.lat], zoom: Math.max(mapa.getZoom(), 7), duration: 400 });
      return;
    }
    const r = resaltar(ubigeo, encuadrar);
    renderUbicacion(punto, ubigeo, r, invertido);
  }

  function cambiarModo(nuevo: Modo) {
    modo = nuevo;
    for (const radio of radiosModo) radio.checked = radio.value === nuevo;
    campoUbigeo.hidden = nuevo !== 'ubigeo';
    campoCoordenadas.hidden = nuevo !== 'coordenadas';
    mapa.getCanvas().style.cursor = nuevo === 'coordenadas' ? 'crosshair' : '';
    if (nuevo === 'ubigeo') {
      ultimaUbicacion++; // descarta búsquedas por coordenadas en curso
      clearTimeout(esperaCoordenadas);
      mostrarPunto(null);
      actualizar();
      input.focus();
    } else {
      void buscarCoordenadas();
      inputCoordenadas.focus();
    }
  }

  for (const radio of radiosModo) {
    radio.addEventListener('change', () => radio.checked && cambiarModo(radio.value as Modo));
  }
  input.addEventListener('input', actualizar);
  // Mientras se escribe, espera una pausa; Enter busca de inmediato.
  inputCoordenadas.addEventListener('input', () => {
    clearTimeout(esperaCoordenadas);
    esperaCoordenadas = setTimeout(() => void buscarCoordenadas(), ESPERA_COORDENADAS_MS);
  });
  inputCoordenadas.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void buscarCoordenadas();
    }
  });

  const params = new URLSearchParams(location.search);
  const coordenadasIniciales = params.get('c');
  if (coordenadasIniciales) {
    inputCoordenadas.value = coordenadasIniciales.replace(',', ', ');
    cambiarModo('coordenadas');
  } else {
    input.value = params.get('u') ?? '';
    actualizar();
    input.focus();
  }
}
