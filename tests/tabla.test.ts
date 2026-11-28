import { describe, expect, it } from 'vitest';
import {
  FILTROS_VACIOS,
  filtrarFilas,
  filtrosAUrl,
  filtrosDesdeUrl,
  normalizarTexto,
  opcionesDepartamento,
  opcionesProvincia,
  ordenarFilas,
  paginar,
  totalPoblacion,
  type FilaUbigeo,
} from '../src/lib/tabla';

const fila = (
  ubigeo: string, distrito: string, provincia: string, departamento: string,
  poblacion: number | null = 100, superficie: number | null = 10,
): FilaUbigeo => ({ ubigeo, distrito, provincia, departamento, poblacion, superficie });

const filas: FilaUbigeo[] = [
  fila('150101', 'Lima', 'Lima', 'Lima', 268352, 21.98),
  fila('150132', 'San Juan de Lurigancho', 'Lima', 'Lima', 1162000, 131.25),
  fila('150501', 'San Vicente de Cañete', 'Cañete', 'Lima', 59000, 512.95),
  fila('070101', 'Callao', 'Callao', 'Callao', 451260, 45.65),
  fila('210806', 'Nuñoa', 'Melgar', 'Puno', null, 2200.16),
];

describe('normalizarTexto', () => {
  it('quita tildes, pasa a minúsculas y colapsa espacios', () => {
    expect(normalizarTexto('  Ñuñoa   CAÑETE  Apurímac ')).toBe('nunoa canete apurimac');
  });
});

describe('filtrarFilas', () => {
  const ubigeos = (f: Partial<typeof FILTROS_VACIOS>) =>
    filtrarFilas(filas, { ...FILTROS_VACIOS, ...f }).map((x) => x.ubigeo);

  it('sin filtros devuelve todo', () => {
    expect(ubigeos({})).toHaveLength(filas.length);
  });

  it('dígitos filtran por prefijo de ubigeo', () => {
    expect(ubigeos({ texto: '1501' })).toEqual(['150101', '150132']);
  });

  it('texto busca en los tres nombres sin importar tildes ni mayúsculas', () => {
    expect(ubigeos({ texto: 'canete' })).toEqual(['150501']);
    expect(ubigeos({ texto: 'NUNOA' })).toEqual(['210806']);
  });

  it('varias palabras deben aparecer todas', () => {
    expect(ubigeos({ texto: 'san lima' })).toEqual(['150132', '150501']);
    expect(ubigeos({ texto: 'san callao' })).toEqual([]);
  });

  it('combina departamento, provincia y texto', () => {
    expect(ubigeos({ departamento: '15' })).toEqual(['150101', '150132', '150501']);
    expect(ubigeos({ departamento: '15', provincia: '1505' })).toEqual(['150501']);
    expect(ubigeos({ departamento: '15', texto: 'juan' })).toEqual(['150132']);
  });
});

describe('ordenarFilas', () => {
  it('ordena texto en español y respeta la dirección', () => {
    const asc = ordenarFilas(filas, { columna: 'distrito', ascendente: true }).map((f) => f.distrito);
    expect(asc).toEqual(['Callao', 'Lima', 'Nuñoa', 'San Juan de Lurigancho', 'San Vicente de Cañete']);
    const desc = ordenarFilas(filas, { columna: 'distrito', ascendente: false }).map((f) => f.distrito);
    expect(desc[0]).toBe('San Vicente de Cañete');
  });

  it('ordena números y deja los nulos al final en ambas direcciones', () => {
    const asc = ordenarFilas(filas, { columna: 'poblacion', ascendente: true }).map((f) => f.ubigeo);
    expect(asc).toEqual(['150501', '150101', '070101', '150132', '210806']);
    const desc = ordenarFilas(filas, { columna: 'poblacion', ascendente: false }).map((f) => f.ubigeo);
    expect(desc.at(-1)).toBe('210806');
  });

  it('no modifica el arreglo original', () => {
    const copia = [...filas];
    ordenarFilas(filas, { columna: 'superficie', ascendente: false });
    expect(filas).toEqual(copia);
  });
});

describe('paginar', () => {
  const numeros = Array.from({ length: 23 }, (_, i) => i + 1);

  it('corta la página pedida', () => {
    expect(paginar(numeros, 2, 10)).toEqual({ filas: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20], pagina: 2, totalPaginas: 3, desde: 11, hasta: 20 });
  });

  it('acota páginas fuera de rango', () => {
    expect(paginar(numeros, 99, 10).pagina).toBe(3);
    expect(paginar(numeros, 0, 10).pagina).toBe(1);
  });

  it('sin filas: una página vacía', () => {
    expect(paginar([], 1, 10)).toEqual({ filas: [], pagina: 1, totalPaginas: 1, desde: 0, hasta: 0 });
  });
});

describe('opciones de filtros', () => {
  it('departamentos únicos ordenados por código', () => {
    expect(opcionesDepartamento(filas)).toEqual([
      { codigo: '07', nombre: 'Callao' },
      { codigo: '15', nombre: 'Lima' },
      { codigo: '21', nombre: 'Puno' },
    ]);
  });

  it('provincias del departamento elegido', () => {
    expect(opcionesProvincia(filas, '15')).toEqual([
      { codigo: '1501', nombre: 'Lima' },
      { codigo: '1505', nombre: 'Cañete' },
    ]);
    expect(opcionesProvincia(filas, '')).toHaveLength(4);
  });
});

describe('totalPoblacion', () => {
  it('suma ignorando nulos', () => {
    expect(totalPoblacion(filas)).toBe(268352 + 1162000 + 59000 + 451260);
  });
});

describe('filtros en la URL', () => {
  it('ida y vuelta', () => {
    const f = { texto: 'san juan', departamento: '15', provincia: '1501' };
    expect(filtrosDesdeUrl(filtrosAUrl(f))).toEqual(f);
  });

  it('omite filtros vacíos', () => {
    expect(filtrosAUrl(FILTROS_VACIOS).toString()).toBe('');
  });

  it('descarta códigos inválidos y provincias de otro departamento', () => {
    expect(filtrosDesdeUrl(new URLSearchParams('dep=1x&prov=150'))).toEqual(FILTROS_VACIOS);
    expect(filtrosDesdeUrl(new URLSearchParams('dep=15&prov=0701')).provincia).toBe('');
  });
});
