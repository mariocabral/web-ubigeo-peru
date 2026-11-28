# CLAUDE.md

Contexto completo del proyecto (decisiones, arquitectura, problemas conocidos y pendientes):

@Proyect.md

## Reglas rápidas

- Frontend 100% estático (`output: 'static'`): no agregar SSR, endpoints ni actions de Astro. Si hace falta un backend, va como servicio aparte.
- No quitar `setWorkerUrl(urlWorker)` de `src/scripts/mapa.ts`: sin eso, el worker de MapLibre 6 no carga.
- La lógica pura va en `src/lib/` y lleva tests en `tests/`. El procesamiento geográfico pesado va en `scripts/build-geo.mjs`, no en el navegador.
- Insertar texto en el DOM con `textContent`, nunca con `innerHTML`.
- Si se agrega un recurso externo, actualizar la CSP en `public/_headers`.
- Código y textos de UI en español.
- Antes de dar algo por terminado: `npm test` y `npm run build`.
- Al cerrar una tarea relevante, actualizar la sección "Pendientes" de `Proyect.md`.
