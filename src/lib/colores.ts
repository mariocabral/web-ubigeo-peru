// Mantener sincronizado con las variables --color-* de src/styles/global.css
export const COLORES = {
  principal: '#d7263d',
  vecino: '#f4a261',
  resto: '#d4d4d4',
  neutro: '#e7e5e0',
  borde: '#4b5563',
  fondo: '#f7f7f5',
  punto: '#1f2328',
} as const;

// Peso de la opacidad de cada categoría, relativo a la de las coincidencias. El resto pesa poco
// para no tapar calles ni relieve del mapa base.
const PESOS = { principal: 1, vecino: 0.85, resto: 0.25, neutro: 0.25 } as const;

export type Opacidades = Record<keyof typeof PESOS, number>;

/** Transparencia inicial de la barra: 0.4 da opacidad 0.6 a las coincidencias. */
export const TRANSPARENCIA_INICIAL = 0.4;

/**
 * Opacidad del relleno de cada categoría para una transparencia entre 0 (opaco) y 1 (invisible).
 * Valores fuera de rango o no numéricos se acotan; NaN se trata como la transparencia inicial.
 */
export function opacidades(transparencia: number): Opacidades {
  const t = Number.isNaN(transparencia) ? TRANSPARENCIA_INICIAL : Math.min(1, Math.max(0, transparencia));
  const factor = 1 - t;
  const redondear = (n: number) => Math.round(n * 1000) / 1000;
  return {
    principal: redondear(PESOS.principal * factor),
    vecino: redondear(PESOS.vecino * factor),
    resto: redondear(PESOS.resto * factor),
    neutro: redondear(PESOS.neutro * factor),
  };
}
