import { describe, expect, it } from 'vitest';
import { opacidades, TRANSPARENCIA_INICIAL } from '../src/lib/colores';

describe('opacidades', () => {
  it('transparencia 0: coincidencias opacas y el resto en proporción', () => {
    expect(opacidades(0)).toEqual({ principal: 1, vecino: 0.85, resto: 0.25, neutro: 0.25 });
  });

  it('transparencia 1: todo invisible', () => {
    expect(opacidades(1)).toEqual({ principal: 0, vecino: 0, resto: 0, neutro: 0 });
  });

  it('la transparencia inicial da 0.6 a las coincidencias', () => {
    expect(opacidades(TRANSPARENCIA_INICIAL).principal).toBe(0.6);
  });

  it('acota valores fuera de rango y trata NaN como la inicial', () => {
    expect(opacidades(-2)).toEqual(opacidades(0));
    expect(opacidades(7)).toEqual(opacidades(1));
    expect(opacidades(Number.NaN)).toEqual(opacidades(TRANSPARENCIA_INICIAL));
  });

  it('mantiene el orden principal ≥ vecino ≥ resto', () => {
    for (const t of [0, 0.25, 0.5, 0.75]) {
      const o = opacidades(t);
      expect(o.principal).toBeGreaterThanOrEqual(o.vecino);
      expect(o.vecino).toBeGreaterThanOrEqual(o.resto);
    }
  });
});
