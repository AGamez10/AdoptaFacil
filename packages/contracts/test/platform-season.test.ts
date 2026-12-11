import { describe, expect, it } from 'vitest';
import { activePlatformSeason, parseSeasonMode } from '../src';

// Fechas en UTC; la temporada se mide en hora Colombia (UTC-5).
const at = (iso: string) => new Date(iso);

describe('activePlatformSeason', () => {
  it('se enciende en diciembre y hasta Reyes', () => {
    expect(activePlatformSeason(at('2026-12-11T12:00:00Z'))).toBe('navidad');
    expect(activePlatformSeason(at('2027-01-07T12:00:00Z'))).toBe('navidad');
    expect(activePlatformSeason(at('2026-11-20T12:00:00Z'))).toBe('navidad');
  });

  it('se apaga sola fuera de la ventana (hora Colombia)', () => {
    expect(activePlatformSeason(at('2027-01-08T12:00:00Z'))).toBeNull();
    expect(activePlatformSeason(at('2026-07-15T12:00:00Z'))).toBeNull();
    // 20 nov 03:00 UTC = 19 nov 22:00 en Colombia: todavía no.
    expect(activePlatformSeason(at('2026-11-20T03:00:00Z'))).toBeNull();
  });

  it('el interruptor la apaga o la fuerza', () => {
    expect(activePlatformSeason(at('2026-12-24T12:00:00Z'), 'off')).toBeNull();
    expect(activePlatformSeason(at('2026-07-15T12:00:00Z'), 'navidad')).toBe('navidad');
    expect(activePlatformSeason(at('2026-12-24T12:00:00Z'), 'algo-raro')).toBe('navidad');
  });

  it('parseSeasonMode tolera mayúsculas y vacíos', () => {
    expect(parseSeasonMode(' OFF ')).toBe('off');
    expect(parseSeasonMode(undefined)).toBe('auto');
  });
});
