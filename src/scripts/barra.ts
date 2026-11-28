import { normalizarConsulta } from '../lib/ubigeo';

/**
 * Búsqueda de la barra de navegación (páginas sin mapa): lleva al mapa con ?u=<ubigeo>.
 * Se navega con JS en vez de enviar el formulario porque la CSP tiene form-action 'none'.
 */
export function iniciarBusquedaBarra() {
  const formulario = document.querySelector<HTMLFormElement>('#busqueda-barra');
  const input = document.querySelector<HTMLInputElement>('#busqueda-ubigeo');
  if (!formulario || !input) return;
  const base = formulario.dataset.base ?? '/';

  input.addEventListener('input', () => {
    const limpio = normalizarConsulta(input.value);
    if (input.value !== limpio) input.value = limpio;
  });

  formulario.addEventListener('submit', (e) => {
    e.preventDefault();
    const consulta = normalizarConsulta(input.value);
    location.assign(consulta ? `${base}?u=${consulta}` : base);
  });
}
