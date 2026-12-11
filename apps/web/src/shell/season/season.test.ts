import { describe, expect, it } from 'vitest';
import { resolveSeason } from './season';

const dic = new Date('2026-12-11T15:00:00Z');
const jul = new Date('2026-07-11T15:00:00Z');

describe('resolveSeason', () => {
  it('por fecha cuando no hay interruptores', () => {
    expect(resolveSeason(dic, undefined, null)).toBe('navidad');
    expect(resolveSeason(jul, undefined, null)).toBeNull();
  });
  it('VITE_SEASONAL_THEME=off la apaga', () => {
    expect(resolveSeason(dic, 'off', null)).toBeNull();
  });
  it('la vista previa por URL gana sobre el build', () => {
    expect(resolveSeason(jul, 'off', 'navidad')).toBe('navidad');
    expect(resolveSeason(dic, undefined, 'off')).toBeNull();
    expect(resolveSeason(dic, 'off', 'auto')).toBeNull();
  });
});
