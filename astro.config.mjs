// @ts-check
import { defineConfig } from 'astro/config';

// Sitio 100% estático: sin runtime de servidor (sin SSR, ni endpoints, ni actions).
// Se publica en cualquier CDN; la superficie de ataque es solo HTML/JS/JSON estáticos.
export default defineConfig({
  output: 'static',
  vite: {
    // Nunca incrustar scripts ni assets en el HTML: la CSP (public/_headers) usa script-src 'self'
    // sin 'unsafe-inline', así que todo JS debe servirse como archivo propio.
    build: { assetsInlineLimit: 0 },
  },
});
