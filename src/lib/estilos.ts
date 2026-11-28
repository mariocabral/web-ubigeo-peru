// Lógica pura para combinar varios estilos de mapa base en uno solo (sin DOM ni runtime de MapLibre;
// solo se usan sus tipos). Así se puede cambiar de vista con setLayoutProperty, sin setStyle: no se
// pierden las capas propias, sus filtros ni el detalle ya cargado, y los tiles se descargan una vez.
import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';

export interface EstiloCombinado {
  estilo: StyleSpecification;
  /** Por variante: ids de las capas que se muestran al activarla (las que no venían ocultas). */
  capas: Record<string, string[]>;
}

/** Separador entre el nombre de la variante y el id original de la capa: `claro/water`. */
export const SEPARADOR = '/';

/**
 * Une estilos que comparten fuentes, glyphs y sprite. Las capas se renombran con el prefijo de su
 * variante y solo quedan visibles las de `activa`. Orden: primero toda la geometría (no-symbol) de
 * todas las variantes y después todas las etiquetas (symbol), para que las capas propias puedan
 * insertarse antes de la primera etiqueta y queden debajo de los nombres en cualquier variante.
 */
export function combinarEstilos(
  estilos: Record<string, StyleSpecification>,
  activa: string,
): EstiloCombinado {
  const nombres = Object.keys(estilos);
  if (nombres.length === 0) throw new Error('No hay estilos para combinar');
  if (!estilos[activa]) throw new Error(`Variante activa desconocida: ${activa}`);

  const primero = estilos[nombres[0]];
  const sources: StyleSpecification['sources'] = {};
  const geometria: LayerSpecification[] = [];
  const etiquetas: LayerSpecification[] = [];
  const capas: Record<string, string[]> = {};

  for (const nombre of nombres) {
    const estilo = estilos[nombre];
    for (const clave of ['glyphs', 'sprite'] as const) {
      if (JSON.stringify(estilo[clave]) !== JSON.stringify(primero[clave])) {
        throw new Error(`Los estilos no comparten ${clave}: ${nombre}`);
      }
    }
    for (const [id, fuente] of Object.entries(estilo.sources)) {
      if (sources[id] && JSON.stringify(sources[id]) !== JSON.stringify(fuente)) {
        throw new Error(`La fuente "${id}" difiere entre estilos (${nombre})`);
      }
      sources[id] = fuente;
    }

    capas[nombre] = [];
    for (const capa of estilo.layers) {
      const id = `${nombre}${SEPARADOR}${capa.id}`;
      const oculta = capa.layout?.visibility === 'none';
      if (!oculta) capas[nombre].push(id);
      const copia = {
        ...capa,
        id,
        layout: { ...capa.layout, visibility: nombre === activa && !oculta ? 'visible' : 'none' },
      } as LayerSpecification;
      (capa.type === 'symbol' ? etiquetas : geometria).push(copia);
    }
  }

  const estilo: StyleSpecification = {
    version: 8,
    sources,
    layers: [...geometria, ...etiquetas],
  };
  if (primero.glyphs) estilo.glyphs = primero.glyphs;
  if (primero.sprite) estilo.sprite = primero.sprite;
  return { estilo, capas };
}
