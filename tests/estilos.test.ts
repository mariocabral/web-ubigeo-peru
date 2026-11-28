import { describe, expect, it } from 'vitest';
import type { StyleSpecification } from 'maplibre-gl';
import { combinarEstilos } from '../src/lib/estilos';

const fuentes: StyleSpecification['sources'] = {
  omt: { type: 'vector', url: 'https://tiles.example/planet' },
};

const claro: StyleSpecification = {
  version: 8,
  glyphs: 'https://tiles.example/fonts/{fontstack}/{range}.pbf',
  sprite: 'https://tiles.example/sprites/ofm',
  sources: fuentes,
  layers: [
    { id: 'fondo', type: 'background' },
    { id: 'agua', type: 'fill', source: 'omt', 'source-layer': 'water' },
    { id: 'nombres', type: 'symbol', source: 'omt', 'source-layer': 'place' },
  ],
};

const detallado: StyleSpecification = {
  ...claro,
  layers: [
    { id: 'fondo', type: 'background' },
    { id: 'calles', type: 'line', source: 'omt', 'source-layer': 'transportation' },
    { id: 'nombres', type: 'symbol', source: 'omt', 'source-layer': 'place' },
    // Geometría después de una etiqueta: debe quedar antes de todas las etiquetas.
    { id: 'edificios', type: 'fill', source: 'omt', 'source-layer': 'building' },
    { id: 'oculta', type: 'line', source: 'omt', 'source-layer': 'boundary', layout: { visibility: 'none' } },
  ],
};

describe('combinarEstilos', () => {
  const { estilo, capas } = combinarEstilos({ claro, detallado }, 'claro');
  const ids = estilo.layers.map((c) => c.id);
  const visibilidad = (id: string) => estilo.layers.find((c) => c.id === id)?.layout?.visibility;

  it('prefija los ids con la variante', () => {
    expect(ids).toContain('claro/agua');
    expect(ids).toContain('detallado/calles');
  });

  it('pone toda la geometría antes que todas las etiquetas', () => {
    const primeraEtiqueta = estilo.layers.findIndex((c) => c.type === 'symbol');
    expect(estilo.layers.slice(primeraEtiqueta).every((c) => c.type === 'symbol')).toBe(true);
    expect(ids.indexOf('detallado/edificios')).toBeLessThan(primeraEtiqueta);
  });

  it('solo muestra la variante activa', () => {
    expect(visibilidad('claro/agua')).toBe('visible');
    expect(visibilidad('detallado/calles')).toBe('none');
  });

  it('las capas que venían ocultas no se encienden al activar su variante', () => {
    expect(capas.detallado).not.toContain('detallado/oculta');
    expect(capas.detallado).toContain('detallado/edificios');
    expect(visibilidad('detallado/oculta')).toBe('none');
  });

  it('conserva fuentes, glyphs y sprite compartidos', () => {
    expect(estilo.sources).toEqual(fuentes);
    expect(estilo.glyphs).toBe(claro.glyphs);
    expect(estilo.sprite).toBe(claro.sprite);
  });

  it('rechaza estilos con fuentes o sprite distintos', () => {
    const otraFuente = { ...detallado, sources: { omt: { type: 'vector' as const, url: 'https://otro' } } };
    expect(() => combinarEstilos({ claro, otraFuente }, 'claro')).toThrow(/fuente "omt"/);
    const otroSprite = { ...detallado, sprite: 'https://otro/sprite' };
    expect(() => combinarEstilos({ claro, otroSprite }, 'claro')).toThrow(/sprite/);
  });

  it('rechaza una variante activa desconocida', () => {
    expect(() => combinarEstilos({ claro }, 'satelital')).toThrow(/desconocida/);
  });
});
