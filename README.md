# Ubigeos del Perú

Web interactiva que muestra los ubigeos del Perú en un mapa. Mientras escribes un ubigeo se resaltan:

- **rojo**: las unidades cuyo ubigeo empieza con lo escrito,
- **naranja**: sus vecinas (que limitan con alguna coincidencia),
- **gris**: el resto.

| Dígitos | Nivel mostrado |
|---|---|
| 1–2 | Departamentos |
| 3–4 | Provincias |
| 5–6 | Distritos |

También se puede hacer clic en una unidad para cargar su ubigeo, y compartir una vista con `?u=150101`.

## Stack

- **Astro** en modo `static`: no hay runtime de servidor (sin SSR, endpoints ni actions). El resultado es HTML/JS/JSON que se sirve desde cualquier CDN.
- **MapLibre GL JS** (WebGL, BSD-3) con mapa base de [OpenFreeMap](https://openfreemap.org) (tiles vectoriales de OpenStreetMap, sin API key). Datos del mapa base © colaboradores de OpenStreetMap.
- **mapshaper + topojson-client**, solo en build, para simplificar la geometría y calcular vecinos.

## Uso

```bash
pnpm install
pnpm dev          # genera public/data y levanta http://localhost:4321
pnpm build        # genera public/data y el sitio estático en dist/
pnpm preview
pnpm test         # tests de la lógica de resolución (vitest)
```

`pnpm geo` regenera solo los datos.

## Estructura

```
data/raw/peru_distrital.geojson   Fuente: polígonos distritales con IDDIST, NOMB*
scripts/build-geo.mjs             Build de geometría → public/data/ (gitignored)
src/lib/ubigeo.ts                 Lógica pura: nivel, coincidencias por prefijo, vecinos, bbox
src/lib/colores.ts                Paleta (sincronizar con src/styles/global.css)
src/scripts/mapa.ts               MapLibre + DOM
src/pages/index.astro             Página
public/_headers                   CSP y cabeceras de seguridad (Netlify / Cloudflare Pages)
tests/ubigeo.test.ts
```

### Datos generados (`public/data/`)

- `departamento.geojson`, `provincia.geojson`, `distrito.geojson`: cada feature con `ubigeo` y `nombre` (más `provincia` y `departamento` según el nivel).
- `indice.json`: `{ nivel: { ubigeo: { nombre, bbox, vecinos[] } } }`. La adyacencia se calcula sobre una topología *snapeada*, así que dos unidades son vecinas si comparten un borde.

Para ajustar el detalle de los polígonos, cambia `SIMPLIFICACION` en `scripts/build-geo.mjs`: más porcentaje significa más detalle y más peso.

## Datos: pendientes antes de producción

- La fuente actual es [juaneladio/peru-geojson](https://github.com/juaneladio/peru-geojson) (`peru_distrital_simple.geojson`). Tiene **1,826 distritos**, menos que la cantidad vigente, porque no incluye los distritos creados más recientemente. Conviene reemplazarla por la cartografía oficial vigente (INEI / Geo Perú) y revisar su licencia.
- **INEI vs RENIEC**: algunos ubigeos difieren entre ambas codificaciones. Hay que definir cuál usa la web. Si cambia la fuente o sus nombres de campos, solo hay que ajustar `normalizar()` en `scripts/build-geo.mjs`.

## Notas técnicas

- **Worker de MapLibre 6**: se empaqueta como asset propio (`?url` + `setWorkerUrl`), porque Vite rompe la resolución relativa por defecto. Por eso la CSP permite `worker-src 'self' blob:`.
- El bundle de MapLibre pesa ~1 MB minificado (~280 KB gzip), y Vite muestra una advertencia de tamaño de chunk. Es esperado.
- Los nombres se insertan con `textContent`, nunca con `innerHTML`.
