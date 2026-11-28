// Mantener sincronizado con las variables --color-* de src/styles/global.css
export const COLORES = {
  principal: '#d7263d',
  vecino: '#f4a261',
  resto: '#d4d4d4',
  neutro: '#e7e5e0',
  borde: '#4b5563',
  fondo: '#f7f7f5',
} as const;

// Opacidad del relleno sobre el mapa base: baja para el resto, para no tapar calles ni relieve.
export const OPACIDADES = {
  principal: 0.6,
  vecino: 0.5,
  resto: 0.15,
  neutro: 0.15,
} as const;
