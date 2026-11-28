import type { IControl } from 'maplibre-gl';

// Controles de MapLibre para el mapa. Solo avisan los cambios: qué capas tocar lo decide mapa.ts.
// El texto se inserta con textContent (nunca innerHTML).

abstract class ControlBase implements IControl {
  #contenedor: HTMLElement | null = null;

  protected abstract construir(contenedor: HTMLElement): void;

  onAdd(): HTMLElement {
    const contenedor = document.createElement('div');
    contenedor.className = 'maplibregl-ctrl maplibregl-ctrl-group control-mapa';
    this.construir(contenedor);
    this.#contenedor = contenedor;
    return contenedor;
  }

  onRemove(): void {
    this.#contenedor?.remove();
    this.#contenedor = null;
  }
}

/** Interruptor on/off con una etiqueta (checkbox con role="switch"). */
export class ControlInterruptor extends ControlBase {
  readonly #etiqueta: string;
  readonly #alCambiar: (encendido: boolean) => void;
  readonly #inicial: boolean;

  constructor(etiqueta: string, alCambiar: (encendido: boolean) => void, inicial = false) {
    super();
    this.#etiqueta = etiqueta;
    this.#alCambiar = alCambiar;
    this.#inicial = inicial;
  }

  protected construir(contenedor: HTMLElement) {
    const etiqueta = document.createElement('label');
    etiqueta.className = 'interruptor';
    const interruptor = document.createElement('input');
    interruptor.type = 'checkbox';
    interruptor.setAttribute('role', 'switch');
    interruptor.checked = this.#inicial;
    interruptor.addEventListener('change', () => this.#alCambiar(interruptor.checked));
    const texto = document.createElement('span');
    texto.textContent = this.#etiqueta;
    etiqueta.append(interruptor, texto);
    contenedor.append(etiqueta);
  }
}

/** Barra deslizante de 0 a 100 % que avisa el valor como fracción (0–1) mientras se arrastra. */
export class ControlDeslizador extends ControlBase {
  readonly #etiqueta: string;
  readonly #alCambiar: (fraccion: number) => void;
  readonly #inicial: number;

  constructor(etiqueta: string, alCambiar: (fraccion: number) => void, inicial = 0) {
    super();
    this.#etiqueta = etiqueta;
    this.#alCambiar = alCambiar;
    this.#inicial = inicial;
  }

  protected construir(contenedor: HTMLElement) {
    const etiqueta = document.createElement('label');
    etiqueta.className = 'deslizador';
    const fila = document.createElement('span');
    fila.className = 'deslizador-fila';
    const texto = document.createElement('span');
    texto.textContent = this.#etiqueta;
    const valor = document.createElement('output');

    const barra = document.createElement('input');
    barra.type = 'range';
    barra.min = '0';
    barra.max = '100';
    barra.step = '5';
    barra.value = String(Math.round(this.#inicial * 100));

    const mostrar = () => {
      valor.textContent = `${barra.value} %`;
      barra.setAttribute('aria-valuetext', `${barra.value} por ciento`);
    };
    mostrar();
    barra.addEventListener('input', () => {
      mostrar();
      this.#alCambiar(Number(barra.value) / 100);
    });

    fila.append(texto, valor);
    etiqueta.append(fila, barra);
    contenedor.append(etiqueta);
  }
}
