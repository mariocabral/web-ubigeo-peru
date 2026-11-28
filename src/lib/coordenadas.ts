// Lógica pura (sin DOM ni MapLibre) para la búsqueda por coordenadas.
import type { Geometry, Position } from 'geojson';
import type { Unidad } from './ubigeo';

export interface Punto {
  lat: number;
  lon: number;
}

export type Lectura =
  | { ok: true; punto: Punto; invertido: boolean }
  | { ok: false; error: string };

/** Caja que envuelve al Perú: [oeste, sur, este, norte]. */
export const PERU: [number, number, number, number] = [-81.4, -18.4, -68.6, 0.1];

// Un número decimal (con punto) seguido opcionalmente de ° y de una letra de hemisferio.
// O = oeste (español); W = west.
const NUMERO = /([-+]?\d+(?:\.\d+)?)\s*°?\s*([NSEOW])?\b/gi;

export function dentroDelPeru({ lat, lon }: Punto): boolean {
  const [oeste, sur, este, norte] = PERU;
  return lon >= oeste && lon <= este && lat >= sur && lat <= norte;
}

/**
 * Lee "latitud, longitud" en grados decimales. Acepta coma, punto y coma o espacios como
 * separador y letras de hemisferio (`12.05 S 77.04 O`). Si el orden parece invertido
 * (longitud primero) y sin letras que lo fijen, lo corrige e informa `invertido`.
 */
export function leerCoordenadas(texto: string): Lectura {
  const limpio = texto.trim();
  if (!limpio) return { ok: false, error: '' };

  const partes = [...limpio.matchAll(NUMERO)];
  const sobrante = limpio.replace(NUMERO, '').replace(/[\s,;]/g, '');
  if (partes.length !== 2 || sobrante) {
    return { ok: false, error: 'Escribe latitud y longitud en grados decimales, p. ej. -12.0464, -77.0428.' };
  }

  const valores = partes.map(([, numero, letra]) => {
    const l = letra?.toUpperCase();
    let v = Number(numero);
    if (l === 'S' || l === 'O' || l === 'W') v = -Math.abs(v);
    if (l === 'N' || l === 'E') v = Math.abs(v);
    const eje = !l ? null : l === 'N' || l === 'S' ? 'lat' : 'lon';
    return { v, eje };
  });

  const [a, b] = valores;
  if (a.eje && a.eje === b.eje) {
    return { ok: false, error: 'Las dos coordenadas tienen el mismo eje (N/S o E/O).' };
  }
  const fijado = a.eje !== null || b.eje !== null;
  const aEsLon = a.eje === 'lon' || b.eje === 'lat';
  let punto: Punto = aEsLon ? { lat: b.v, lon: a.v } : { lat: a.v, lon: b.v };

  if (Math.abs(punto.lat) > 90 || Math.abs(punto.lon) > 180) {
    const alReves = { lat: punto.lon, lon: punto.lat };
    if (!fijado && Math.abs(alReves.lat) <= 90 && dentroDelPeru(alReves)) {
      return { ok: true, punto: alReves, invertido: true };
    }
    return { ok: false, error: 'Coordenadas fuera de rango (latitud ±90°, longitud ±180°).' };
  }

  let invertido = false;
  if (!dentroDelPeru(punto) && !fijado) {
    const alReves = { lat: punto.lon, lon: punto.lat };
    if (dentroDelPeru(alReves)) {
      punto = alReves;
      invertido = true;
    }
  }
  if (!dentroDelPeru(punto)) {
    return { ok: false, error: `El punto ${formatearPunto(punto)} está fuera del Perú.` };
  }
  return { ok: true, punto, invertido };
}

/** "-12.04640, -77.04280" (latitud, longitud; 5 decimales ≈ 1 m). */
export function formatearPunto({ lat, lon }: Punto): string {
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

/** Ubigeos cuyo bbox contiene al punto: los únicos en los que vale la pena probar la geometría. */
export function candidatosPorBbox(punto: Punto, unidades: Record<string, Unidad>): string[] {
  return Object.keys(unidades)
    .filter((u) => {
      const [oeste, sur, este, norte] = unidades[u].bbox;
      return punto.lon >= oeste && punto.lon <= este && punto.lat >= sur && punto.lat <= norte;
    })
    .sort();
}

/** Ray casting par-impar sobre todos los anillos: los huecos quedan fuera. */
function enAnillos(anillos: Position[][], x: number, y: number): boolean {
  let dentro = false;
  for (const anillo of anillos) {
    for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
      const [xi, yi] = anillo[i];
      const [xj, yj] = anillo[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
    }
  }
  return dentro;
}

/** ¿El punto cae dentro de un Polygon o MultiPolygon? Otras geometrías: false. */
export function contienePunto(geometria: Geometry, { lat, lon }: Punto): boolean {
  if (geometria.type === 'Polygon') return enAnillos(geometria.coordinates, lon, lat);
  if (geometria.type === 'MultiPolygon') {
    return geometria.coordinates.some((poligono) => enAnillos(poligono, lon, lat));
  }
  return false;
}
