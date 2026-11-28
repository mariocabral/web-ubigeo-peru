// Códigos departamentales del ubigeo (INEI) con sus nombres oficiales, con tildes.
// Fuente: https://es.wikipedia.org/wiki/Ubigeo («Códigos departamentales»).
// Los nombres de GeoDir vienen sin tildes; esta lista se usa donde se muestran departamentos.
export const DEPARTAMENTOS: Readonly<Record<string, string>> = {
  '01': 'Amazonas',
  '02': 'Áncash',
  '03': 'Apurímac',
  '04': 'Arequipa',
  '05': 'Ayacucho',
  '06': 'Cajamarca',
  '07': 'Callao',
  '08': 'Cusco',
  '09': 'Huancavelica',
  '10': 'Huánuco',
  '11': 'Ica',
  '12': 'Junín',
  '13': 'La Libertad',
  '14': 'Lambayeque',
  '15': 'Lima',
  '16': 'Loreto',
  '17': 'Madre de Dios',
  '18': 'Moquegua',
  '19': 'Pasco',
  '20': 'Piura',
  '21': 'Puno',
  '22': 'San Martín',
  '23': 'Tacna',
  '24': 'Tumbes',
  '25': 'Ucayali',
};

/** Nombre del departamento de un ubigeo de cualquier nivel, o el respaldo si el código no existe. */
export function nombreDepartamento(ubigeo: string, respaldo = ''): string {
  return DEPARTAMENTOS[ubigeo.slice(0, 2)] ?? respaldo;
}
