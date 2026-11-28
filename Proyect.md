# Proyecto: Ubigeos del Perú — contexto para continuar el desarrollo

> Documento de traspaso para retomar el desarrollo con Claude Code (CLI).
> Resume las decisiones, el estado actual y los pendientes de la sesión inicial (2026-11-27).
> Para el uso diario ver `README.md`.

## Objetivo

Web interactiva que muestre información geográfica sobre un mapa del Perú.

**Primera funcionalidad (implementada):** un input donde, a medida que se escribe un ubigeo,
se resaltan en el mapa las áreas que representa:
- **color principal** (rojo `#d7263d`): unidades cuyo ubigeo empieza con lo escrito,
- **color secundario** (naranja `#f4a261`): sus vecinas (comparten borde con alguna coincidencia),
- **gris** (`#d4d4d4`): el resto.

El ubigeo es jerárquico: 2 dígitos = departamento, 4 = provincia, 6 = distrito.

## Decisiones tomadas (y por qué)

### Framework: Astro en modo estático (no Next.js)
- Next.js tuvo muchas vulnerabilidades en 2026, varias críticas con RCE (Server Actions/RSC,
  Image Optimization/sharp con SVG, `ImageResponse`, bypass de middleware, SSRF).
- Astro también tuvo CVEs (SSRF en páginas de error prerenderizadas, CSRF en `astro/hono`),
  pero todos en modo SSR o en adaptadores.
- **La superficie de ataque viene del runtime de servidor.** Con `output: 'static'` no hay
  servidor: solo HTML/JS/JSON en un CDN.
- **Regla:** mantener el frontend 100% estático. Si hace falta backend (búsquedas, datos por
  ubigeo, auth), hacerlo como **servicio aparte (Spring Boot)**, no con SSR, endpoints ni
  actions de Astro.

### Librería de mapas: MapLibre GL JS (no Leaflet)
Alternativas evaluadas: Leaflet, MapLibre GL, OpenLayers, D3/SVG, deck.gl.
- MapLibre usa WebGL. Resaltar mientras se escribe es solo cambiar una expresión de
  `fill-color` (`setPaintProperty`), sin recrear capas.
- Tiene licencia BSD-3, a diferencia de Mapbox GL, que es propietario y requiere token.
- Leaflet está en modo mantenimiento. A esta escala (~1,800 polígonos) el rendimiento no
  decide la elección.
- **Mapa base: OpenFreeMap** (estilo `positron`, tiles vectoriales de OpenStreetMap, sin API key
  ni límites). Opciones descartadas: Google Maps (API key, facturación y términos que restringen
  mezclarlo con capas propias en otro renderer), `tile.openstreetmap.org` (raster, su política de
  uso no admite apps en producción), MapTiler/Stadia/Carto (key expuesta en el frontend y cuotas).
  Riesgo: es un tercero sin SLA. La URL está en la constante `ESTILO_BASE` de `mapa.ts`, así que
  se puede migrar a PMTiles propio (Protomaps) sin tocar el resto.
  Las capas propias se insertan debajo de la primera capa `symbol` (etiquetas) y el relleno es
  semitransparente (`OPACIDADES` en `colores.ts`). La atribución © OpenStreetMap es obligatoria.

### Datos: preprocesados en build
`scripts/build-geo.mjs` (mapshaper + topojson-client):
1. Normaliza los atributos de la fuente (`IDDIST`, `NOMBDIST`, `NOMBPROV`, `NOMBDEP`) a
   `ubigeo`, `nombre`, `provincia`, `departamento`.
2. Genera 3 niveles disolviendo por prefijo (`ubigeo_dep` = 2 dígitos, `ubigeo_prov` = 4).
3. Hace snap y simplifica preservando topología (`SIMPLIFICACION`: dep 6%, prov 12%, dist 35%).
4. Calcula la adyacencia por nivel con `neighbors()` sobre TopoJSON y el bbox de cada unidad.
5. Escribe en `public/data/` (gitignored): `{departamento,provincia,distrito}.geojson` y
   `indice.json` = `{ nivel: { ubigeo: { nombre, provincia?, departamento?, bbox, vecinos[] } } }`.

Tamaños actuales: dep 39 KB, prov 138 KB, dist 693 KB, más el índice (~380 KB).

## Arquitectura

```
data/raw/peru_distrital.geojson   Fuente cruda (juaneladio/peru-geojson, 1,826 distritos)
scripts/build-geo.mjs             Build de geometría → public/data/  (corre en predev/prebuild)
src/lib/ubigeo.ts                 Lógica PURA (testeable): normalizarConsulta, nivelPara, resolver, bboxDe
src/lib/colores.ts                Paleta. Sincronizar a mano con las variables --color-* de global.css
src/scripts/mapa.ts               MapLibre + DOM: capas por nivel, input, panel, clic, ?u= en la URL
src/pages/index.astro             Única página (panel lateral + mapa)
src/styles/global.css
public/_headers                   CSP y cabeceras de seguridad (formato Netlify / Cloudflare Pages)
public/favicon.svg
tests/ubigeo.test.ts              vitest, 14 tests sobre src/lib/ubigeo.ts
```

Comportamiento de `mapa.ts`:
- Hay 2 capas por nivel (`<nivel>-relleno`, `<nivel>-borde`). Solo el nivel activo está visible.
- `fill-color`: `['case', ['in', ubigeo, coincidencias], principal, ['in', ubigeo, vecinos], vecino, resto]`.
  Con el input vacío todo se pinta con el color neutro.
- `fitBounds` al bbox de coincidencias + vecinos (padding 48, maxZoom 10). Sin coincidencias, a todo el Perú.
- Clic en una unidad: pone su ubigeo en el input. La URL se mantiene en `?u=<ubigeo>` (`history.replaceState`).
- Los nombres se insertan con `textContent` (nunca `innerHTML`).

## Comandos

```bash
pnpm install
pnpm dev          # predev: pnpm run geo → astro dev (http://localhost:4321)
pnpm build        # prebuild: pnpm run geo → dist/
pnpm preview
pnpm test         # vitest run
pnpm geo          # solo regenerar public/data
```

Versiones: Node ≥ 22 (`.nvmrc`), astro ^7.4.13, maplibre-gl ^6.20.0, mapshaper ^0.8.14,
topojson-client ^3.1.0, vitest ^3.2.0.

## Problemas conocidos y detalles importantes

- **Worker de MapLibre 6:** no tiene export por defecto (usar imports con nombre). Además, su
  worker se resuelve relativo al módulo, lo que se rompe al empaquetar con Vite. Se resolvió así:
  ```ts
  import urlWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
  setWorkerUrl(urlWorker);
  ```
  **No quitar esto**, o el mapa queda en blanco con "Worker failed to load".
- **CSP:** necesita `worker-src 'self' blob:`, `style-src 'unsafe-inline'` (estilos que inyecta
  Astro y MapLibre) y `connect-src https://tiles.openfreemap.org` (estilo, tiles, glyphs y sprites). Si se agrega un recurso externo, actualizar `public/_headers`.
- **Tamaño del bundle:** el JS de MapLibre pesa ~1 MB minificado (~280 KB gzip). La advertencia
  de Vite sobre chunks grandes es esperada.
- **Entorno de la sesión inicial:** se generó desde una sesión sin permiso de borrado, por eso no
  se inicializó git. Si `node_modules` o `dist` quedaron inconsistentes:
  `rm -rf node_modules dist && pnpm install`.
- La única unidad sin vecinos es `211302 ANAPIA` (isla del lago Titicaca). Es correcto.

## Pendientes / próximos pasos

1. **Datos oficiales:** la fuente actual está desactualizada (1,826 distritos frente a los
   ~1,890 vigentes). Reemplazar por la cartografía vigente (INEI / Geo Perú), revisar su licencia
   y ajustar `normalizar()` si cambian los nombres de campos.
2. **INEI vs RENIEC:** algunos ubigeos difieren entre ambas codificaciones. Decidir cuál usar
   (o mantener una tabla de equivalencias).
3. ~~`git init` y primer commit.~~ Hecho. Gestor de paquetes: pnpm (`packageManager` en `package.json`).
4. Decidir qué cuenta como "vecino" en consultas parciales. Hoy se usan las unidades del mismo
   nivel (escribir `15` resalta departamentos vecinos; con un prefijo de distrito, los distritos
   vecinos). Hay que confirmar que es lo que se quiere.
5. Posibles mejoras:
   - búsqueda por nombre además de por código (autocompletado),
   - tooltip al pasar el mouse,
   - accesibilidad del mapa (tabla alternativa de resultados),
   - si el peso de los datos molesta: PMTiles/vector tiles o carga del nivel distrito bajo demanda,
   - CI (tests + build), deploy estático (Cloudflare Pages / Netlify / GCS + CDN),
   - mapa base propio: extraer un `.pmtiles` del Perú (Protomaps) y servirlo desde un bucket/CDN
     propio, con fuentes y sprites propios, para no depender de OpenFreeMap (CSP de vuelta a `'self'`).
6. Si llega a necesitarse un backend: API Spring Boot separada y el frontend sigue estático
   (actualizar `connect-src` en la CSP).

## Convenciones

- Código, nombres y textos de UI en **español**.
- La lógica de negocio va en `src/lib/` sin dependencias de DOM ni de MapLibre, con tests en `tests/`.
- Todo cálculo geográfico pesado se hace en build (`scripts/`), no en el navegador.
- No introducir SSR, endpoints ni actions de Astro (ver "Decisiones").
