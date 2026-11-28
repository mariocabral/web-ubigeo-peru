// Vista de tabla: DOM y estado. La lógica (filtrar, ordenar, paginar) está en src/lib/tabla.ts.
// Todo el texto se inserta con textContent (nunca innerHTML).
import { nombreDepartamento } from '../lib/departamentos';
import {
  filtrarFilas,
  filtrosAUrl,
  filtrosDesdeUrl,
  FILTROS_VACIOS,
  opcionesDepartamento,
  opcionesProvincia,
  ordenarFilas,
  paginar,
  totalPoblacion,
  type Columna,
  type FilaUbigeo,
  type Filtros,
  type Opcion,
  type Orden,
} from '../lib/tabla';

const TAMANO_PAGINA = 50;
const ESPERA_TEXTO_MS = 150;

const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');
const entero = new Intl.NumberFormat('es-PE');
const decimal = new Intl.NumberFormat('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;

function llenarSelect(select: HTMLSelectElement, opciones: Opcion[], todos: string, valor: string) {
  const primera = document.createElement('option');
  primera.value = '';
  primera.textContent = todos;
  select.replaceChildren(
    primera,
    ...opciones.map((o) => {
      const op = document.createElement('option');
      op.value = o.codigo;
      op.textContent = `${o.codigo} · ${o.nombre}`;
      return op;
    }),
  );
  select.value = opciones.some((o) => o.codigo === valor) ? valor : '';
}

function celda(texto: string, clase?: string): HTMLTableCellElement {
  const td = document.createElement('td');
  td.textContent = texto;
  if (clase) td.className = clase;
  return td;
}

export async function iniciarTabla() {
  const respuesta = await fetch(`${base}data/tabla.json`);
  if (!respuesta.ok) throw new Error(`No se pudo cargar tabla.json (${respuesta.status})`);
  const filasCrudas: FilaUbigeo[] = await respuesta.json();
  // GeoDir trae los departamentos sin tildes: se muestran con el nombre oficial.
  const filas = filasCrudas.map((f) => ({ ...f, departamento: nombreDepartamento(f.ubigeo, f.departamento) }));

  const texto = $<HTMLInputElement>('#filtro-texto');
  const departamento = $<HTMLSelectElement>('#filtro-departamento');
  const provincia = $<HTMLSelectElement>('#filtro-provincia');
  const limpiar = $<HTMLButtonElement>('#filtro-limpiar');
  const resumen = $<HTMLElement>('#resumen');
  const cuerpo = $<HTMLTableSectionElement>('#tabla-ubigeos tbody');
  const encabezados = [...document.querySelectorAll<HTMLTableCellElement>('#tabla-ubigeos th[data-columna]')];
  const anterior = $<HTMLButtonElement>('#pagina-anterior');
  const siguiente = $<HTMLButtonElement>('#pagina-siguiente');
  const paginaActual = $<HTMLElement>('#pagina-actual');

  let filtros: Filtros = filtrosDesdeUrl(new URLSearchParams(location.search));
  let orden: Orden = { columna: 'ubigeo', ascendente: true };
  let pagina = 1;

  llenarSelect(departamento, opcionesDepartamento(filas), 'Todos', filtros.departamento);
  llenarSelect(provincia, opcionesProvincia(filas, filtros.departamento), 'Todas', filtros.provincia);
  texto.value = filtros.texto;

  function guardarEnUrl() {
    const params = filtrosAUrl(filtros);
    history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
  }

  function render() {
    const filtradas = ordenarFilas(filtrarFilas(filas, filtros), orden);
    const p = paginar(filtradas, pagina, TAMANO_PAGINA);
    pagina = p.pagina;

    cuerpo.replaceChildren(
      ...p.filas.map((f) => {
        const tr = document.createElement('tr');
        const tdUbigeo = document.createElement('td');
        const enlace = document.createElement('a');
        enlace.href = `${base}?u=${f.ubigeo}`;
        enlace.textContent = f.ubigeo;
        enlace.title = `Ver ${f.distrito} en el mapa`;
        tdUbigeo.append(enlace);
        tdUbigeo.className = 'codigo';
        tr.append(
          tdUbigeo,
          celda(f.departamento),
          celda(f.provincia),
          celda(f.distrito),
          celda(f.poblacion === null ? '—' : entero.format(f.poblacion), 'numero'),
          celda(f.superficie === null ? '—' : decimal.format(f.superficie), 'numero'),
        );
        return tr;
      }),
    );

    if (filtradas.length === 0) {
      const tr = document.createElement('tr');
      const td = celda('Ningún distrito coincide con los filtros.', 'vacio');
      td.colSpan = encabezados.length;
      tr.append(td);
      cuerpo.append(tr);
    }

    const n = filtradas.length;
    resumen.textContent =
      `${entero.format(n)} distrito${n === 1 ? '' : 's'}` +
      (n ? ` · población total ${entero.format(totalPoblacion(filtradas))}` : '') +
      (n > TAMANO_PAGINA ? ` · mostrando ${entero.format(p.desde)}–${entero.format(p.hasta)}` : '');

    paginaActual.textContent = `Página ${p.pagina} de ${p.totalPaginas}`;
    anterior.disabled = p.pagina <= 1;
    siguiente.disabled = p.pagina >= p.totalPaginas;

    for (const th of encabezados) {
      const activa = th.dataset.columna === orden.columna;
      if (activa) th.setAttribute('aria-sort', orden.ascendente ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    }
  }

  function aplicarFiltros(cambios: Partial<Filtros>) {
    filtros = { ...filtros, ...cambios };
    pagina = 1;
    guardarEnUrl();
    render();
  }

  let espera: ReturnType<typeof setTimeout> | undefined;
  texto.addEventListener('input', () => {
    clearTimeout(espera);
    espera = setTimeout(() => aplicarFiltros({ texto: texto.value }), ESPERA_TEXTO_MS);
  });

  departamento.addEventListener('change', () => {
    llenarSelect(provincia, opcionesProvincia(filas, departamento.value), 'Todas', '');
    aplicarFiltros({ departamento: departamento.value, provincia: '' });
  });

  provincia.addEventListener('change', () => aplicarFiltros({ provincia: provincia.value }));

  limpiar.addEventListener('click', () => {
    clearTimeout(espera);
    texto.value = '';
    departamento.value = '';
    llenarSelect(provincia, opcionesProvincia(filas, ''), 'Todas', '');
    aplicarFiltros(FILTROS_VACIOS);
    texto.focus();
  });

  // El formulario no se envía (la CSP tiene form-action 'none'): todo se filtra en el navegador.
  $<HTMLFormElement>('#filtros').addEventListener('submit', (e) => e.preventDefault());

  for (const th of encabezados) {
    th.querySelector('button')!.addEventListener('click', () => {
      const columna = th.dataset.columna as Columna;
      orden = { columna, ascendente: orden.columna === columna ? !orden.ascendente : true };
      pagina = 1;
      render();
    });
  }

  anterior.addEventListener('click', () => { pagina -= 1; render(); });
  siguiente.addEventListener('click', () => { pagina += 1; render(); });

  render();
}
