// Lógica pura (sin DOM) de la vista de tabla: filtrar, ordenar y paginar las filas distritales.

export interface FilaUbigeo {
  ubigeo: string;
  departamento: string;
  provincia: string;
  distrito: string;
  poblacion: number | null;
  /** km² */
  superficie: number | null;
}

export type Columna = keyof FilaUbigeo;

export interface Filtros {
  /** Texto libre: dígitos = prefijo de ubigeo; letras = palabras en distrito, provincia o departamento. */
  texto: string;
  /** Código de 2 dígitos, o '' para todos. */
  departamento: string;
  /** Código de 4 dígitos, o '' para todas. */
  provincia: string;
}

export interface Orden {
  columna: Columna;
  ascendente: boolean;
}

export interface Opcion {
  codigo: string;
  nombre: string;
}

export const FILTROS_VACIOS: Filtros = { texto: '', departamento: '', provincia: '' };

/** Minúsculas, sin tildes ni espacios repetidos: «  Ñuñoa  CAÑETE » → «nunoa canete». */
export function normalizarTexto(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function filtrarFilas(filas: FilaUbigeo[], filtros: Filtros): FilaUbigeo[] {
  const texto = normalizarTexto(filtros.texto);
  const esCodigo = /^\d+$/.test(texto);
  const palabras = esCodigo || !texto ? [] : texto.split(' ');

  return filas.filter((f) => {
    if (filtros.departamento && !f.ubigeo.startsWith(filtros.departamento)) return false;
    if (filtros.provincia && !f.ubigeo.startsWith(filtros.provincia)) return false;
    if (esCodigo) return f.ubigeo.startsWith(texto);
    if (palabras.length) {
      const nombres = normalizarTexto(`${f.distrito} ${f.provincia} ${f.departamento}`);
      return palabras.every((p) => nombres.includes(p));
    }
    return true;
  });
}

const comparadorTexto = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

/** Devuelve una copia ordenada. Los valores nulos van siempre al final; empata por ubigeo. */
export function ordenarFilas(filas: FilaUbigeo[], orden: Orden): FilaUbigeo[] {
  const signo = orden.ascendente ? 1 : -1;
  return [...filas].sort((a, b) => {
    const x = a[orden.columna];
    const y = b[orden.columna];
    if (x === null || y === null) {
      if (x !== y) return x === null ? 1 : -1;
    } else {
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : comparadorTexto.compare(String(x), String(y));
      if (c !== 0) return c * signo;
    }
    return a.ubigeo.localeCompare(b.ubigeo);
  });
}

export interface Pagina<T> {
  filas: T[];
  /** Página actual (desde 1), acotada al rango válido. */
  pagina: number;
  totalPaginas: number;
  /** Índice (desde 1) de la primera y la última fila mostradas; 0 si no hay filas. */
  desde: number;
  hasta: number;
}

export function paginar<T>(filas: T[], pagina: number, tamano: number): Pagina<T> {
  const totalPaginas = Math.max(1, Math.ceil(filas.length / tamano));
  const actual = Math.min(totalPaginas, Math.max(1, Math.floor(pagina) || 1));
  const inicio = (actual - 1) * tamano;
  const visibles = filas.slice(inicio, inicio + tamano);
  return {
    filas: visibles,
    pagina: actual,
    totalPaginas,
    desde: visibles.length ? inicio + 1 : 0,
    hasta: inicio + visibles.length,
  };
}

/** Departamentos presentes en las filas, ordenados por código. */
export function opcionesDepartamento(filas: FilaUbigeo[]): Opcion[] {
  return opciones(filas, 2, (f) => f.departamento);
}

/** Provincias de un departamento ('' = todas), ordenadas por código. */
export function opcionesProvincia(filas: FilaUbigeo[], departamento: string): Opcion[] {
  return opciones(
    filas.filter((f) => f.ubigeo.startsWith(departamento)),
    4,
    (f) => f.provincia,
  );
}

function opciones(filas: FilaUbigeo[], largo: number, nombre: (f: FilaUbigeo) => string): Opcion[] {
  const vistas = new Map<string, string>();
  for (const f of filas) {
    const codigo = f.ubigeo.slice(0, largo);
    if (!vistas.has(codigo)) vistas.set(codigo, nombre(f));
  }
  return [...vistas]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([codigo, n]) => ({ codigo, nombre: n }));
}

/** Suma de población de las filas (ignora nulos). */
export function totalPoblacion(filas: FilaUbigeo[]): number {
  return filas.reduce((s, f) => s + (f.poblacion ?? 0), 0);
}

/**
 * Lee los filtros desde los parámetros de la URL (?q=&dep=&prov=). Descarta valores inválidos y una
 * provincia que no pertenezca al departamento elegido.
 */
export function filtrosDesdeUrl(params: URLSearchParams): Filtros {
  const dep = params.get('dep') ?? '';
  const prov = params.get('prov') ?? '';
  const departamento = /^\d{2}$/.test(dep) ? dep : '';
  const provincia = /^\d{4}$/.test(prov) && (!departamento || prov.startsWith(departamento)) ? prov : '';
  return { texto: (params.get('q') ?? '').slice(0, 80), departamento, provincia };
}

/** Parámetros de URL para unos filtros (omite los vacíos). */
export function filtrosAUrl(filtros: Filtros): URLSearchParams {
  const params = new URLSearchParams();
  if (filtros.texto.trim()) params.set('q', filtros.texto.trim());
  if (filtros.departamento) params.set('dep', filtros.departamento);
  if (filtros.provincia) params.set('prov', filtros.provincia);
  return params;
}
