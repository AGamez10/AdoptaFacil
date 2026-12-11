import { COLOMBIA_POSTAL_CODES } from './colombia-postal-codes.data';

/** Minúsculas, sin tildes, sin puntuación ni "D.C.", espacios simples. */
export function normalizePlaceName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\bd\s*\.?\s*c\b\.?/g, ' ')
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

type Entry = { name: string; postal: string };

const byDepartment = new Map<string, Entry[]>(
  Object.entries(COLOMBIA_POSTAL_CODES).map(([department, list]) => [
    normalizePlaceName(department),
    list.map(([name, postal]) => ({ name: normalizePlaceName(name), postal })),
  ]),
);

/**
 * Código postal de un municipio colombiano a partir del departamento y la
 * ciudad que escribió el comprador, para que no tenga que saberlo. Busca el
 * nombre exacto (sin tildes ni mayúsculas); si no, un municipio cuyo nombre
 * contenga lo escrito o al revés, solo cuando hay uno; si no, el de la capital
 * del departamento. `null` solo si el departamento no existe.
 */
export function colombiaPostalCode(department: string, city: string): string | null {
  const list = byDepartment.get(normalizePlaceName(department));
  if (!list || list.length === 0) return null;
  const wanted = normalizePlaceName(city);
  if (wanted) {
    const exact = list.find((e) => e.name === wanted);
    if (exact) return exact.postal;
    const padded = ` ${wanted} `;
    const partial = list.filter(
      (e) => ` ${e.name} `.includes(padded) || padded.includes(` ${e.name} `),
    );
    if (partial.length === 1) return partial[0]!.postal;
  }
  return list[0]!.postal;
}
