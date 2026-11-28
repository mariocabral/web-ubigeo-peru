// Lógica pura (sin DOM ni MapLibre) para resolver qué resaltar a partir del texto ingresado.

export type Nivel = 'departamento' | 'provincia' | 'distrito';

export interface Unidad {
  nombre: string;
  provincia?: string;
  departamento?: string;
  bbox: [number, number, number, number];
  vecinos: string[];
}

export type Indice = Record<Nivel, Record<string, Unidad>>;

export interface Resolucion {
  consulta: string;
  nivel: Nivel;
  coincidencias: string[];
  vecinos: string[];
}

/** Deja solo dígitos, como máximo 6 (longitud de un ubigeo distrital). */
export function normalizarConsulta(texto: string): string {
  return texto.replace(/\D/g, '').slice(0, 6);
}

/** 1-2 dígitos → departamento, 3-4 → provincia, 5-6 → distrito. */
export function nivelPara(consulta: string): Nivel {
  if (consulta.length <= 2) return 'departamento';
  if (consulta.length <= 4) return 'provincia';
  return 'distrito';
}

/**
 * Unidades del nivel cuyo ubigeo empieza con la consulta, y sus vecinos
 * (adyacentes a alguna coincidencia que no sean coincidencias).
 */
export function resolver(texto: string, indice: Indice): Resolucion {
  const consulta = normalizarConsulta(texto);
  const nivel = nivelPara(consulta);
  const unidades = indice[nivel];

  const coincidencias = consulta
    ? Object.keys(unidades).filter((u) => u.startsWith(consulta)).sort()
    : [];

  const enCoincidencia = new Set(coincidencias);
  const vecinos = new Set<string>();
  for (const u of coincidencias) {
    for (const v of unidades[u].vecinos) if (!enCoincidencia.has(v)) vecinos.add(v);
  }

  return { consulta, nivel, coincidencias, vecinos: [...vecinos].sort() };
}

/** Bbox que envuelve a todas las unidades indicadas, o null si no hay ninguna. */
export function bboxDe(
  ubigeos: string[],
  unidades: Record<string, Unidad>,
): [number, number, number, number] | null {
  if (ubigeos.length === 0) return null;
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const u of ubigeos) {
    const [a, b, c, d] = unidades[u].bbox;
    minX = Math.min(minX, a); minY = Math.min(minY, b);
    maxX = Math.max(maxX, c); maxY = Math.max(maxY, d);
  }
  return [minX, minY, maxX, maxY];
}

/**
 * Departamentos (2 primeros dígitos) que contienen a las unidades indicadas, sin repetir y
 * ordenados. El detalle de la geometría está partido por departamento: esto dice qué cargar.
 */
export function departamentosDe(ubigeos: string[]): string[] {
  return [...new Set(ubigeos.map((u) => u.slice(0, 2)))].sort();
}
