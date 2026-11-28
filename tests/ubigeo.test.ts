import { describe, expect, it } from 'vitest';
import {
  bboxDe,
  departamentosDe,
  nivelPara,
  normalizarConsulta,
  resolver,
  type Indice,
} from '../src/lib/ubigeo';

const u = (vecinos: string[], bbox: [number, number, number, number] = [0, 0, 1, 1]) => ({
  nombre: 'X', bbox, vecinos,
});

// Mini-país de prueba: A(01) – B(02) – C(03) en línea.
const indice: Indice = {
  departamento: { '01': u(['02']), '02': u(['01', '03']), '03': u(['02']) },
  provincia: { '0101': u(['0102', '0201']), '0102': u(['0101']), '0201': u(['0101']) },
  distrito: { '010101': u(['010102']), '010102': u(['010101']) },
};

describe('normalizarConsulta', () => {
  it('quita lo que no es dígito y corta en 6', () => {
    expect(normalizarConsulta(' 15-01a01999 ')).toBe('150101');
  });
});

describe('nivelPara', () => {
  it.each([
    ['', 'departamento'], ['1', 'departamento'], ['15', 'departamento'],
    ['150', 'provincia'], ['1501', 'provincia'],
    ['15010', 'distrito'], ['150101', 'distrito'],
  ])('%s → %s', (q, nivel) => expect(nivelPara(q)).toBe(nivel));
});

describe('resolver', () => {
  it('vacío no resalta nada', () => {
    expect(resolver('', indice)).toMatchObject({ coincidencias: [], vecinos: [] });
  });

  it('departamento exacto y sus vecinos', () => {
    expect(resolver('02', indice)).toMatchObject({ coincidencias: ['02'], vecinos: ['01', '03'] });
  });

  it('prefijo parcial: los vecinos excluyen a las coincidencias', () => {
    const r = resolver('0', indice);
    expect(r.coincidencias).toEqual(['01', '02', '03']);
    expect(r.vecinos).toEqual([]);
  });

  it('prefijo de provincia', () => {
    const r = resolver('010', indice);
    expect(r.nivel).toBe('provincia');
    expect(r.coincidencias).toEqual(['0101', '0102']);
    expect(r.vecinos).toEqual(['0201']);
  });

  it('sin coincidencias', () => {
    expect(resolver('99', indice).coincidencias).toEqual([]);
  });
});

describe('bboxDe', () => {
  it('envuelve varias unidades', () => {
    const unidades = { a: u([], [0, 0, 1, 1]), b: u([], [-2, 0.5, 0.5, 3]) };
    expect(bboxDe(['a', 'b'], unidades)).toEqual([-2, 0, 1, 3]);
    expect(bboxDe([], unidades)).toBeNull();
  });
});

describe('departamentosDe', () => {
  it('vacío no pide ningún departamento', () => {
    expect(departamentosDe([])).toEqual([]);
  });

  it('toma los 2 primeros dígitos de cualquier nivel, sin repetir y ordenados', () => {
    expect(departamentosDe(['150101', '07', '1501', '070105', '15'])).toEqual(['07', '15']);
  });
});
