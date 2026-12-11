import { PORTAL_TEMPLATE_SEASONS, colombiaMonthDay } from './portals';

/**
 * Decoración de temporada de TODA la plataforma (landing, navegación,
 * páginas públicas, paneles y correos). Independiente de la plantilla de
 * portal que elige cada organización: esto solo viste la marca AdoptaFácil.
 *
 * Se enciende sola dentro de su ventana de fechas (calendario de Colombia) y
 * se apaga sola al terminar. Un interruptor (`SEASONAL_THEME` en la API,
 * `VITE_SEASONAL_THEME` en la web) la fuerza:
 *   - `auto` (por defecto): según la fecha.
 *   - `off`: apagada aunque estemos en temporada.
 *   - `navidad`: encendida aunque estemos fuera (para revisar el diseño).
 */
export type PlatformSeason = 'navidad';

export const PLATFORM_SEASON_MODES = ['auto', 'off', 'navidad'] as const;
export type PlatformSeasonMode = (typeof PLATFORM_SEASON_MODES)[number];

/** Misma ventana que la plantilla Navidad del portal (decisión del dueño, 2026-11-24). */
export const PLATFORM_SEASONS: Readonly<Record<PlatformSeason, { from: string; to: string }>> = {
  navidad: PORTAL_TEMPLATE_SEASONS.navidad ?? { from: '11-20', to: '01-07' },
};

/** Interpreta el valor del interruptor; cualquier valor desconocido es `auto`. */
export function parseSeasonMode(value: string | null | undefined): PlatformSeasonMode {
  const v = (value ?? '').trim().toLowerCase();
  return (PLATFORM_SEASON_MODES as readonly string[]).includes(v)
    ? (v as PlatformSeasonMode)
    : 'auto';
}

/** La temporada que viste hoy la plataforma, o `null` si ninguna. */
export function activePlatformSeason(
  now: Date = new Date(),
  mode: string | null | undefined = 'auto',
): PlatformSeason | null {
  const parsed = parseSeasonMode(mode);
  if (parsed === 'off') return null;
  if (parsed !== 'auto') return parsed;
  const md = colombiaMonthDay(now);
  for (const [id, { from, to }] of Object.entries(PLATFORM_SEASONS) as [
    PlatformSeason,
    { from: string; to: string },
  ][]) {
    const inside = from <= to ? md >= from && md <= to : md >= from || md <= to;
    if (inside) return id;
  }
  return null;
}
