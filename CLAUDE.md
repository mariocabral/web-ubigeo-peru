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
- Antes de dar algo por terminado: `pnpm test` y `pnpm build`.
- Al cerrar una tarea relevante, actualizar la sección "Pendientes" de `Proyect.md`.

## Agent skills

### Issue tracker

Los issues viven como markdown local en `.scratch/<feature>/`. Ver `docs/agents/issue-tracker.md`.

### Triage labels

Las cinco etiquetas por defecto (needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix), como línea `Status:` en cada issue. Ver `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` y `docs/adr/` en la raíz. Ver `docs/agents/domain.md`.
