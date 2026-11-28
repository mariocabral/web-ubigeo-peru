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

### Hosting: Cloudflare Workers con assets estáticos
- Se eligió por: soporte nativo de `public/_headers` (la CSP depende de cabeceras HTTP), ancho de banda
  gratis e ilimitado para assets, PoP en Lima, TLS y dominio propio gratis. Cloudflare recomienda Workers
  por sobre Pages para proyectos nuevos.
- Descartados: **GitHub Pages** (no admite cabeceras propias, y `frame-ancestors` no funciona en `<meta>`),
  Netlify (techo de tráfico en el plan gratuito) y GCS/Firebase (egreso pagado y cabeceras duplicadas en otro
  formato). Si el backend Spring Boot va a GCP, el frontend puede seguir en Cloudflare.
- El Worker **no tiene código** (`wrangler.jsonc` sin `main`): no agregar `main` ni lógica de servidor ahí.
- Caché en `_headers`: `/_astro/*` inmutable (hash en el nombre). `/data/*` con `max-age=3600`, porque los
  archivos de `build-geo.mjs` no llevan hash. Si se les agrega hash, se puede subir.
- Deploy: `.github/workflows/ci.yml` (job `deploy` solo en `main`, con los secretos `CLOUDFLARE_API_TOKEN` y
  `CLOUDFLARE_ACCOUNT_ID`) o a mano con `pnpm cf:deploy` (no `pnpm deploy`: es un comando propio de pnpm). Guía paso a paso: `docs/despliegue-cloudflare.md`. Local con cabeceras reales: `pnpm cf:dev`.

### Librería de mapas: MapLibre GL JS (no Leaflet)
Alternativas evaluadas: Leaflet, MapLibre GL, OpenLayers, D3/SVG, deck.gl.
- MapLibre usa WebGL. Resaltar mientras se escribe es solo cambiar una expresión de
  `fill-color` (`setPaintProperty`), sin recrear capas.
- Tiene licencia BSD-3, a diferencia de Mapbox GL, que es propietario y requiere token.
- Leaflet está en modo mantenimiento. A esta escala (~1,800 polígonos) el rendimiento no
  decide la elección.
- **Mapa base: OpenFreeMap** (tiles vectoriales de OpenStreetMap, sin API key ni límites), con
  dos vistas: `positron` (claro, por defecto) y `liberty` (detallado, con más color). Opciones descartadas: Google Maps (API key, facturación y términos que restringen
  mezclarlo con capas propias en otro renderer), `tile.openstreetmap.org` (raster, su política de
  uso no admite apps en producción), MapTiler/Stadia/Carto (key expuesta en el frontend y cuotas).
  Riesgo: es un tercero sin SLA. Las URLs están en `ESTILOS_BASE` de `mapa.ts`, así que
  se puede migrar a PMTiles propio (Protomaps) sin tocar el resto.
  **Cambio de vista sin `setStyle`:** `setStyle` recrea el estilo, borra las capas propias y falla
  si se tocan capas mientras carga. Como ambos estilos comparten fuentes, glyphs y sprite,
  `combinarEstilos()` (`src/lib/estilos.ts`) los une en uno solo con ids prefijados
  (`claro/…`, `detallado/…`): primero toda la geometría y después todas las etiquetas. Cambiar de
  vista es solo `setLayoutProperty('visibility')`, y los tiles se descargan una sola vez. Si se
  agrega una vista que no comparta fuentes o sprite, `combinarEstilos` falla a propósito.
  Las capas propias se insertan debajo de la primera capa `symbol` (etiquetas). El relleno es
  semitransparente: `opacidades(transparencia)` en `colores.ts`. La atribución © OpenStreetMap es obligatoria.

### Datos: preprocesados en build
`scripts/build-geo.mjs` (mapshaper + topojson-client):
1. Lee el shapefile de GeoDir (`data/geodir/geodir_ubigeo_inei.{shp,shx,dbf}`, codificación
   INEI, 1,874 distritos, ~196 mil vértices). El `.dbf` viene en **latin1** (no tiene `.cpg`) y no
   hay `.prj`: las coordenadas ya están en lon/lat WGS84.
2. Normaliza los atributos (`ubigeo`, `distrito`, `provincia`, `departamen`) a
   `ubigeo`, `nombre`, `provincia`, `departamento`. Valida ubigeos de 6 dígitos sin duplicados.
3. Genera 3 niveles disolviendo por prefijo (`ubigeo_dep` = 2 dígitos, `ubigeo_prov` = 4), con snap y `-clean`.
4. Calcula la adyacencia (`neighbors()`) y el bbox **sobre la geometría completa**, más las
   correcciones de `VECINOS_EXTRA`.
5. Escribe en `public/data/` (gitignored; se borra y regenera en cada build) dos versiones:
   - **base** `{departamento,provincia,distrito}.geojson`: simplificada preservando topología
     (`SIMPLIFICACION`: dep 3%, prov 4%, dist 6%), 5 decimales. Para la vista general.
   - **detalle** `detalle/<nivel>/<dd>.geojson`: geometría completa (6 decimales, la precisión de
     la fuente), partida por departamento. El navegador la pide solo para lo resaltado.
   - `indice.json` = `{ nivel: { ubigeo: { nombre, provincia?, departamento?, bbox, vecinos[] } } }`.
   Los GeoJSON solo llevan `ubigeo` en sus propiedades (los nombres están en el índice).

Tamaños actuales:
- base: dep 39 KB, prov 135 KB, dist 760 KB;
- detalle: dep 950 KB, prov 2.2 MB, dist 5.5 MB en total (el mayor archivo es `distrito/21` con 426 KB);
- índice: ~380 KB.
Se descarga solo el detalle de los departamentos que tocan las unidades resaltadas.

## Arquitectura

```
data/geodir/geodir_ubigeo_inei.*  Fuente: shapefile distrital de GeoDir (INEI, 1,874 distritos)
data/raw/peru_distrital.geojson   Fuente anterior (juaneladio/peru-geojson, 1,826). Ya no se usa
scripts/build-geo.mjs             Build de geometría → public/data/  (corre en predev/prebuild)
src/lib/ubigeo.ts                 Lógica PURA (testeable): normalizarConsulta, nivelPara, resolver, bboxDe, departamentosDe
src/lib/coordenadas.ts            Lógica PURA: leerCoordenadas, dentroDelPeru, candidatosPorBbox, contienePunto (búsqueda por coordenadas)
src/lib/colores.ts                Paleta y opacidades(transparencia). Sincronizar colores con --color-* de global.css
src/lib/estilos.ts                Lógica PURA: combinarEstilos (une las vistas del mapa base en un estilo)
src/scripts/mapa.ts               MapLibre + DOM: capas por nivel, búsqueda por ubigeo y por coordenadas, panel, clic, ?u= / ?c= en la URL
src/scripts/controles.ts          Controles de MapLibre: ControlInterruptor y ControlDeslizador
src/layouts/Base.astro            <head> + barra de navegación (Mapa · ¿Qué es el ubigeo? · Tabla) común a todas
src/pages/index.astro             /        Mapa (panel lateral + mapa)
src/pages/ubigeo.astro            /ubigeo/ Explicación del ubigeo (estática; cifras y ejemplos de tabla.json en build)
src/pages/tabla.astro             /tabla/  Tabla de distritos con filtros
src/scripts/tabla.ts              DOM de la tabla (filtros, orden por columna, paginación de 50, ?q=&dep=&prov=)
src/scripts/barra.ts              Búsqueda de la barra (en /ubigeo/ y /tabla/): navega a /?u=<ubigeo>
src/lib/tabla.ts                  Lógica PURA de la tabla: filtrarFilas, ordenarFilas, paginar, opciones, filtros↔URL
src/lib/departamentos.ts          Los 25 códigos departamentales con nombre oficial (con tildes)
src/styles/global.css
public/_headers                   CSP, cabeceras de seguridad y caché (formato _headers de Cloudflare)
wrangler.jsonc                    Cloudflare Workers solo con assets (sin `main`): sirve dist/
.github/workflows/ci.yml          CI: tests + build en PR/push; deploy a Cloudflare desde main
src/components/Licencia.astro     Aviso de licencia (AGPL-3.0 + enlace al código fuente), en todas las páginas
src/pages/404.astro               Página 404 (la sirve Cloudflare con not_found_handling: 404-page)
public/favicon.svg
tests/                            vitest, 69 tests: ubigeo, coordenadas, colores, estilos, tabla
```

Comportamiento de `mapa.ts`:
- Hay 2 capas base por nivel (`<nivel>-relleno`, `<nivel>-borde`). Solo el nivel activo está visible.
- Encima hay una fuente `detalle` (capas `detalle-relleno` y `detalle-borde`) con la geometría
  completa de coincidencias + vecinos. Al escribir, primero se resalta la base simplificada. Después
  se cargan los archivos `detalle/<nivel>/<dd>.geojson` necesarios (con caché; ver
  `departamentosDe`), se dibujan y se ocultan esas unidades en la base con `setFilter`.
  Las respuestas de consultas viejas se descartan (`ultimaSolicitud`). Si el detalle falla, queda la base.
- `fill-color`: `['case', ['in', ubigeo, coincidencias], principal, ['in', ubigeo, vecinos], vecino, resto]`.
  Con el input vacío todo se pinta con el color neutro.
- `fitBounds` al bbox de coincidencias + vecinos (padding 48, maxZoom 12). Sin coincidencias, a todo el Perú.
- Controles arriba a la derecha (`src/scripts/controles.ts`). Ninguno se guarda en la URL:
  - **Límites** (encendido): enciende o apaga `*-borde` y `detalle-borde`. La visibilidad de esas
    capas pasa por `aplicarVisibilidad()`, que combina el nivel activo con el interruptor.
  - **Vista detallada** (apagado): alterna el mapa base entre `claro` y `detallado` (`mostrarVista()`).
  - **Transparencia** (0–100 %, inicial 40 %): ajusta la opacidad de los rellenos del nivel activo
    y del detalle (`aplicarOpacidad()`). Los bordes no cambian. Con 0 % las coincidencias quedan opacas;
    los vecinos y el resto mantienen su proporción (pesos 1 / 0.85 / 0.25).
- El panel tiene dos modos de búsqueda (radios `name="modo"`): **Ubigeo** y **Coordenadas**.
- Modo ubigeo: un clic en una unidad pone su ubigeo en el input. La URL se mantiene en `?u=<ubigeo>` (`history.replaceState`).
- Modo coordenadas: se escribe `lat, lon` en grados decimales (también se aceptan `;`, espacios y letras
  N/S/E/O/W). Busca tras una pausa de 450 ms o con Enter. Un clic en el mapa busca ese punto (cursor en cruz).
  Si el orden viene invertido (longitud primero), se corrige y se avisa. El punto se dibuja en la capa `punto`
  (círculo encima de todo). El distrito se encuentra así: se filtran los candidatos por bbox (`indice.json`) y
  se prueba punto-en-polígono sobre la **geometría de detalle**, la misma caché de `cargarDetalle`. Después
  se resalta igual que si se hubiera escrito ese ubigeo de 6 dígitos (coincidencia + vecinos). El panel muestra
  departamento, provincia y distrito. Fuera del Perú, o en mar o lago, no se resalta nada y se avisa.
  La URL queda en `?c=<lat>,<lon>`. Solo un parámetro a la vez: `u` o `c`.
- Los nombres se insertan con `textContent` (nunca `innerHTML`).

Páginas y navegación:
- `Base.astro` pone la barra en todas las páginas. En `/ubigeo/` y `/tabla/` la barra tiene una
  búsqueda que lleva a `/?u=<ubigeo>`. En el mapa no, porque ahí la búsqueda es el panel.
- Los formularios **nunca se envían** (la CSP tiene `form-action 'none'`): todo es JS con `preventDefault`.
- `astro.config.mjs` fija `vite.build.assetsInlineLimit: 0`. Si no, Astro puede incrustar scripts
  chicos en el HTML, y la CSP (`script-src 'self'`, sin `'unsafe-inline'`) los bloquea.
- `/ubigeo/` lee `public/data/tabla.json` en build: depende de que `pnpm geo` haya corrido antes
  (lo garantizan `predev` y `prebuild`). Su texto está adaptado de Wikipedia (CC BY-SA 4.0) y lleva la atribución al pie.
- La tabla muestra los departamentos con tilde (`src/lib/departamentos.ts`); provincias y distritos
  van como vienen de GeoDir.

## Comandos

```bash
pnpm install
pnpm dev          # predev: pnpm run geo → astro dev (http://localhost:4321)
pnpm build        # prebuild: pnpm run geo → dist/
pnpm preview
pnpm test         # vitest run
pnpm geo          # solo regenerar public/data
pnpm cf:dev       # build + wrangler dev (http://localhost:8787, con las cabeceras de _headers)
pnpm cf:deploy    # build + wrangler deploy a Cloudflare (no usar `pnpm deploy`)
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
- Las únicas unidades sin vecinos son `211302 Anapia` y `210103 Amantani` (islas del lago Titicaca). Es correcto.
- **Correcciones de la fuente** (en `scripts/build-geo.mjs`):
  - `VECINOS_EXTRA`: `070105 La Punta` ↔ `070101 Callao`. En GeoDir solo se tocan en un vértice
    (hay una rendija abierta al mar). Subir `snap-interval` lo arregla, pero rompe 13 pares de
    vecinos reales, y `-clean gap-fill-area` no la cierra.
  - `PROVINCIAS_CORREGIDAS`: GeoDir rotula la provincia `1608` como "Maynas" (igual que la `1601`),
    pero es **Putumayo**.
- Los nombres de GeoDir traen ñ pero no tildes en vocales (`Camana`, `Huanuco`, `Apurimac`).

## Pendientes / próximos pasos

1. **Datos oficiales:** ~~reemplazar la fuente de 1,826 distritos~~. Hecho: ahora se usa GeoDir
   (1,874 distritos, unas 7 veces más vértices). Falta: **revisar la licencia de GeoDir**,
   confirmar contra el listado vigente del INEI si faltan distritos creados después y, si se
   quiere, agregar las tildes a los nombres. Decidir si se borra `data/raw/`.
2. **INEI vs RENIEC:** GeoDir usa la codificación INEI. Si hace falta la de RENIEC, mantener una
   tabla de equivalencias. `poblacion` y `superficie` de GeoDir se muestran en la tabla (año de
   referencia desconocido: confirmarlo).
3. ~~`git init` y primer commit.~~ Hecho. Gestor de paquetes: pnpm (`packageManager` en `package.json`).
4. Decidir qué cuenta como "vecino" en consultas parciales. Hoy se usan las unidades del mismo
   nivel (escribir `15` resalta departamentos vecinos; con un prefijo de distrito, los distritos
   vecinos). Hay que confirmar que es lo que se quiere.
5. Posibles mejoras:
   - búsqueda por nombre en el mapa (la tabla ya busca por nombre),
   - ~~búsqueda por coordenadas~~ (hecho). Falta, si se quiere: formato grados-minutos-segundos y botón
     «mi ubicación» (requiere cambiar `Permissions-Policy: geolocation=()` en `public/_headers`),
   - tooltip al pasar el mouse,
   - accesibilidad del mapa (hoy la alternativa es la vista de tabla),
   - si el peso de los datos molesta: PMTiles/vector tiles o carga del nivel distrito bajo demanda,
   - ~~CI (tests + build), deploy estático~~: hecho (Cloudflare Workers + GitHub Actions). Falta: crear el repo
     en GitHub, cargar los secretos de Cloudflare y, cuando se compre, conectar el dominio propio,
   - mapa base propio: extraer un `.pmtiles` del Perú (Protomaps) y servirlo desde un bucket/CDN
     propio, con fuentes y sprites propios, para no depender de OpenFreeMap (CSP de vuelta a `'self'`).
6. **Datos del MEF para la tabla (pendiente):** se pidió usar el
   [Anexo 02 «detalle de municipalidades por turno»](https://www.mef.gob.pe/contenidos/presu_publ/migl/Anexo_02_detalle_municipalidades_por_turno.pdf).
   El sitio del MEF tiene protección anti-bots (Incapsula) y no se puede descargar de forma
   automática. Hay que bajarlo a mano a `data/mef/`, convertirlo en build a JSON y cruzarlo con
   `tabla.json` por ubigeo (columnas y filtros nuevos, p. ej. turno o tipo de municipalidad).
   Mientras tanto, la tabla usa GeoDir.
7. ~~Licencia~~: hecho. Código bajo **AGPL-3.0-only** (`LICENSE`, `package.json`, sección en el README).
   La web lo muestra con `src/components/Licencia.astro`: pie de página en `Base.astro` y pie del panel en el mapa,
   con enlace al código fuente (lo exige la sección 13 de la AGPL). El texto de Wikipedia sigue en CC BY-SA 4.0.
   Falta: que el repo de GitHub sea **público**, o el enlace «código fuente» no cumple la AGPL.
8. Si llega a necesitarse un backend: API Spring Boot separada y el frontend sigue estático
   (actualizar `connect-src` en la CSP).

## Convenciones

- Código, nombres y textos de UI en **español**.
- La lógica de negocio va en `src/lib/` sin dependencias de DOM ni de MapLibre, con tests en `tests/`.
- Todo cálculo geográfico pesado se hace en build (`scripts/`), no en el navegador.
- No introducir SSR, endpoints ni actions de Astro (ver "Decisiones").
