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

La barra de navegación tiene tres secciones:

- **Mapa** (`/`): búsqueda por ubigeo sobre el mapa.
- **¿Qué es el ubigeo?** (`/ubigeo/`): cómo se forma el código, con ejemplos y los 25 códigos departamentales. Contenido adaptado de [Wikipedia](https://es.wikipedia.org/wiki/Ubigeo) (CC BY-SA 4.0).
- **Tabla** (`/tabla/`): todos los distritos, con búsqueda por nombre o código, filtros por departamento y provincia, orden por columna y paginación. Los filtros quedan en la URL (`?q=&dep=&prov=`).

Sobre el mapa hay controles para mostrar u ocultar los **límites**, alternar el mapa base entre la vista clara y la **vista detallada**, y ajustar la **transparencia** de los colores.

## Stack

- **Astro** en modo `static`: no hay runtime de servidor (sin SSR, endpoints ni actions). El resultado es HTML/JS/JSON que se sirve desde cualquier CDN.
- **MapLibre GL JS** (WebGL, BSD-3) con mapa base de [OpenFreeMap](https://openfreemap.org) (tiles vectoriales de OpenStreetMap, sin API key). Datos del mapa base © colaboradores de OpenStreetMap.
- **mapshaper + topojson-client**, solo en build, para simplificar la geometría y calcular vecinos.
- Polígonos de **GeoDir** (codificación INEI, 1,874 distritos). La vista general usa una versión simplificada. Las unidades resaltadas se dibujan con la geometría completa, que se carga bajo demanda por departamento.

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
data/geodir/geodir_ubigeo_inei.*  Fuente: shapefile distrital de GeoDir (ubigeo, distrito, provincia, departamen)
data/raw/peru_distrital.geojson   Fuente anterior (ya no se usa)
scripts/build-geo.mjs             Build de geometría → public/data/ (gitignored)
src/lib/ubigeo.ts                 Lógica pura: nivel, coincidencias por prefijo, vecinos, bbox
src/lib/colores.ts                Paleta y opacidades según la transparencia (sincronizar con src/styles/global.css)
src/lib/estilos.ts                Une las vistas del mapa base (claro/detallado) en un solo estilo
src/scripts/mapa.ts               MapLibre + DOM
src/scripts/controles.ts          Controles del mapa: interruptores Límites y Vista detallada, barra de Transparencia
src/layouts/Base.astro            Esqueleto común + barra de navegación
src/pages/                        index (mapa), ubigeo (explicación), tabla
src/scripts/tabla.ts              Vista de tabla (DOM)
src/lib/tabla.ts                  Lógica pura de la tabla: filtros, orden, paginación
public/_headers                   CSP, cabeceras de seguridad y caché (Cloudflare)
wrangler.jsonc                    Despliegue en Cloudflare Workers (solo assets de dist/)
.github/workflows/ci.yml          CI: tests + build en cada PR; deploy desde main
tests/                            ubigeo, coordenadas, colores, estilos y tabla (vitest)
```

### Datos generados (`public/data/`)

- `departamento.geojson`, `provincia.geojson`, `distrito.geojson`: base simplificada de todo el Perú (features solo con `ubigeo`).
- `detalle/<nivel>/<dd>.geojson`: geometría completa del nivel, partida por departamento `dd`. Se descarga solo para lo resaltado.
- `indice.json`: `{ nivel: { ubigeo: { nombre, provincia?, departamento?, bbox, vecinos[] } } }`. La adyacencia y el bbox se calculan sobre la geometría completa *snapeada*, así que dos unidades son vecinas si comparten un borde.

`SIMPLIFICACION` en `scripts/build-geo.mjs` ajusta solo el peso de la vista general. El detalle de lo resaltado siempre es completo.

## Despliegue (Cloudflare Workers)

Guía paso a paso (cuenta, token, secretos, dominio y verificación): [`docs/despliegue-cloudflare.md`](docs/despliegue-cloudflare.md).

El sitio se publica como un Worker **solo de assets** (`wrangler.jsonc`, sin `main`). Cloudflare sirve
`dist/` desde su CDN y no corre código de servidor propio. Las cabeceras (CSP, HSTS, caché) salen de
`public/_headers`.

```bash
pnpm cf:dev       # build + wrangler dev: sirve dist/ con las cabeceras reales en http://localhost:8787
pnpm cf:deploy    # build + wrangler deploy (requiere `pnpm wrangler login` o CLOUDFLARE_API_TOKEN)
```

**Automático:** `.github/workflows/ci.yml` corre tests y build en cada PR y push. En `main`, además,
despliega el `dist/` probado. Secretos necesarios en GitHub (*Settings → Secrets and variables → Actions*):

- `CLOUDFLARE_API_TOKEN`: token con la plantilla «Edit Cloudflare Workers»,
- `CLOUDFLARE_ACCOUNT_ID`: aparece en el panel de Cloudflare (Workers & Pages → Overview).

La URL inicial es `https://peru-ubigeo.<subdominio>.workers.dev`. **Dominio propio:** con los DNS del dominio
en Cloudflare, se agrega en *Workers & Pages → peru-ubigeo → Settings → Domains & Routes → Custom domain*.
El TLS es automático y no hace falta tocar la CSP, porque usa `'self'`.

Caché: `/_astro/*` es inmutable (nombres con hash). `/data/*` dura 1 hora, porque esos nombres no llevan hash.

## Datos: pendientes antes de producción

- La fuente es el shapefile de **GeoDir** (`data/geodir/`, 1,874 distritos, codificación INEI). Falta revisar su licencia antes de publicar.
- El `.dbf` viene en latin1. Hay dos correcciones manuales en `scripts/build-geo.mjs`: `VECINOS_EXTRA` (La Punta ↔ Callao) y `PROVINCIAS_CORREGIDAS` (1608 = Putumayo).
- **INEI vs RENIEC**: algunos ubigeos difieren entre ambas codificaciones. Si cambia la fuente o sus nombres de campos, solo hay que ajustar `normalizar()` en `scripts/build-geo.mjs`.

## Notas técnicas

- **Worker de MapLibre 6**: se empaqueta como asset propio (`?url` + `setWorkerUrl`), porque Vite rompe la resolución relativa por defecto. Por eso la CSP permite `worker-src 'self' blob:`.
- El bundle de MapLibre pesa ~1 MB minificado (~280 KB gzip), y Vite muestra una advertencia de tamaño de chunk. Es esperado.
- Los nombres se insertan con `textContent`, nunca con `innerHTML`.

## Licencia

El código se publica bajo la **GNU Affero General Public License v3.0** (`AGPL-3.0-only`). Ver [`LICENSE`](LICENSE).
Quien modifique este proyecto y lo ofrezca por la red (por ejemplo, como sitio web) debe publicar su código fuente bajo la misma licencia.

Hay contenidos de terceros que mantienen su propia licencia:

- El texto de `/ubigeo/` y los nombres de `src/lib/departamentos.ts` están adaptados de [Wikipedia](https://es.wikipedia.org/wiki/Ubigeo) y se distribuyen bajo [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.es).
- Mapa base: © colaboradores de [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL), servido por OpenFreeMap / OpenMapTiles.
- Límites distritales: GeoDir (INEI). Su licencia está pendiente de revisión.
