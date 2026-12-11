import { activePlatformSeason, parseSeasonMode, type PlatformSeason } from '@adoptafacil/contracts';

/**
 * Temporada que viste hoy la web (Navidad del 20 de noviembre al 7 de enero,
 * en hora Colombia). Se calcula una sola vez al cargar la página.
 *
 * Interruptores, de mayor a menor prioridad:
 *  1. `?temporada=off|navidad|auto` en la URL: para revisar el diseño. Se
 *     recuerda en la pestaña (sessionStorage) mientras se navega.
 *  2. `VITE_SEASONAL_THEME` en el build (`off` la apaga del todo).
 *  3. La fecha.
 */
const PREVIEW_KEY = 'af-season-preview';

function previewMode(search: string): string | null {
  try {
    const fromUrl = new URLSearchParams(search).get('temporada');
    if (fromUrl !== null) {
      const mode = parseSeasonMode(fromUrl);
      if (mode === 'auto') window.sessionStorage.removeItem(PREVIEW_KEY);
      else window.sessionStorage.setItem(PREVIEW_KEY, mode);
      return mode;
    }
    return window.sessionStorage.getItem(PREVIEW_KEY);
  } catch {
    return null;
  }
}

export function resolveSeason(
  now: Date,
  envMode: string | undefined,
  preview: string | null,
): PlatformSeason | null {
  if (preview && parseSeasonMode(preview) !== 'auto') return activePlatformSeason(now, preview);
  return activePlatformSeason(now, envMode);
}

let current: PlatformSeason | null | undefined;

/** La temporada activa (o `null`). */
export function currentSeason(): PlatformSeason | null {
  if (current === undefined) {
    const preview = typeof window === 'undefined' ? null : previewMode(window.location.search);
    current = resolveSeason(new Date(), import.meta.env.VITE_SEASONAL_THEME, preview);
  }
  return current;
}

/** Marca `<html data-season="navidad">` antes de pintar (lo llama main.tsx). */
export function applySeasonToDocument(): void {
  const season = currentSeason();
  if (season) document.documentElement.dataset.season = season;
  else delete document.documentElement.dataset.season;
}

/** Solo para pruebas. */
export function __setSeasonForTests(season: PlatformSeason | null | undefined): void {
  current = season;
}
