import { describe, expect, it } from 'vitest';
import type { MultiPolygon, Point, Polygon } from 'geojson';
import {
  candidatosPorBbox,
  contienePunto,
  dentroDelPeru,
  formatearPunto,
  leerCoordenadas,
} from '../src/lib/coordenadas';

const LIMA = { lat: -12.0464, lon: -77.0428 };

describe('leerCoordenadas', () => {
  it.each([
    '-12.0464, -77.0428',
    '-12.0464 -77.0428',
    '-12.0464;-77.0428',
    '  -12.0464 ,  -77.0428  ',
    '12.0464 S, 77.0428 O',
    '12.0464°S 77.0428°W',
    '77.0428 W, 12.0464 S',
  ])('%s → Lima', (texto) => {
    expect(leerCoordenadas(texto)).toEqual({ ok: true, punto: LIMA, invertido: false });
  });

  it('corrige el orden invertido (longitud primero)', () => {
    expect(leerCoordenadas('-77.0428, -12.0464')).toEqual({ ok: true, punto: LIMA, invertido: true });
  });

  it('vacío no es error visible', () => {
    expect(leerCoordenadas('   ')).toEqual({ ok: false, error: '' });
  });

  it.each(['-12.04', '-12, -77, 3', 'lima', '-12.04, -77.04 x', '-12,04 -77,04'])('rechaza «%s»', (texto) => {
    const r = leerCoordenadas(texto);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).not.toBe('');
  });

  it('rechaza dos letras del mismo eje', () => {
    expect(leerCoordenadas('12 S, 77 N').ok).toBe(false);
  });

  it('rechaza puntos fuera del Perú', () => {
    const r = leerCoordenadas('40.4168, -3.7038');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/fuera del Perú/);
  });

  it('rechaza valores fuera de rango', () => {
    expect(leerCoordenadas('-120, 300').ok).toBe(false);
  });
});

describe('dentroDelPeru', () => {
  it('Lima sí, Madrid no', () => {
    expect(dentroDelPeru(LIMA)).toBe(true);
    expect(dentroDelPeru({ lat: 40.4, lon: -3.7 })).toBe(false);
  });
});

describe('formatearPunto', () => {
  it('latitud, longitud con 5 decimales', () => {
    expect(formatearPunto(LIMA)).toBe('-12.04640, -77.04280');
  });
});

describe('candidatosPorBbox', () => {
  it('devuelve solo las unidades cuyo bbox contiene el punto, ordenadas', () => {
    const u = (bbox: [number, number, number, number]) => ({ nombre: 'X', bbox, vecinos: [] });
    const unidades = { b: u([0, 0, 2, 2]), a: u([1, 1, 3, 3]), c: u([5, 5, 6, 6]) };
    expect(candidatosPorBbox({ lat: 1.5, lon: 1.5 }, unidades)).toEqual(['a', 'b']);
  });
});

describe('contienePunto', () => {
  // Cuadrado 0..4 con un hueco 1..3.
  const conHueco: Polygon = {
    type: 'Polygon',
    coordinates: [
      [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]],
      [[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]],
    ],
  };

  it('dentro, fuera y en el hueco', () => {
    expect(contienePunto(conHueco, { lon: 0.5, lat: 0.5 })).toBe(true);
    expect(contienePunto(conHueco, { lon: 5, lat: 2 })).toBe(false);
    expect(contienePunto(conHueco, { lon: 2, lat: 2 })).toBe(false);
  });

  it('MultiPolygon: basta con caer en una parte', () => {
    const multi: MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: [
        [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
        [[[10, 10], [11, 10], [11, 11], [10, 11], [10, 10]]],
      ],
    };
    expect(contienePunto(multi, { lon: 10.5, lat: 10.5 })).toBe(true);
    expect(contienePunto(multi, { lon: 5, lat: 5 })).toBe(false);
  });

  it('otras geometrías: false', () => {
    const punto: Point = { type: 'Point', coordinates: [0, 0] };
    expect(contienePunto(punto, { lon: 0, lat: 0 })).toBe(false);
  });
});
