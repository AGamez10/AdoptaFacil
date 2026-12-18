import { describe, expect, it } from 'vitest';
import { LostFoundKind } from '@adoptafacil/contracts';
import {
  daysLeft,
  happenedOnLabel,
  isExpired,
  reportTitle,
  shareText,
  todayInColombia,
  whatsappChatUrl,
  whatsappShareUrl,
  whereAndWhen,
} from './lost-found-view';
import { wrapLines } from '../lib/poster';
import { scaledSize } from '../lib/prepare-photo';

const report = {
  kind: LostFoundKind.Lost,
  species: 'dog' as const,
  petName: 'Tobby',
  happenedOn: '2026-12-07',
  neighborhood: 'Laureles',
  city: 'Medellín',
};

describe('lost-found view helpers', () => {
  it('formats the date and place in plain Spanish', () => {
    expect(happenedOnLabel('2026-12-07')).toBe('7 de diciembre');
    expect(whereAndWhen(report)).toBe('Se perdió el 7 de diciembre en Laureles, Medellín');
    expect(whereAndWhen({ ...report, kind: LostFoundKind.Found })).toMatch(
      /^Encontrado el 7 de diciembre/,
    );
  });

  it('titles with and without a name', () => {
    expect(reportTitle(report)).toBe('Tobby · Perro perdido');
    expect(reportTitle({ kind: LostFoundKind.Found, species: 'cat' })).toBe('Gato encontrado');
  });

  it('uses Colombia time for "today" (UTC-5)', () => {
    expect(todayInColombia(new Date('2026-12-25T03:00:00Z'))).toBe('2026-12-24');
    expect(todayInColombia(new Date('2026-12-25T06:00:00Z'))).toBe('2026-12-25');
  });

  it('knows when a report expired and how many days are left', () => {
    const now = new Date('2026-12-14T12:00:00Z');
    expect(isExpired('2026-12-14T11:59:59Z', now)).toBe(true);
    expect(isExpired('2026-12-20T12:00:00Z', now)).toBe(false);
    expect(daysLeft('2026-12-20T12:00:00Z', now)).toBe(6);
    expect(daysLeft('2026-12-01T00:00:00Z', now)).toBe(0);
  });

  it('the share text carries the link but never a phone number', () => {
    const text = shareText(report, 'https://adoptafacil.co/perdidos/abc');
    expect(text).toContain('SE BUSCA: Tobby · Perro perdido');
    expect(text).toContain('https://adoptafacil.co/perdidos/abc');
    expect(text).not.toMatch(/\d{7,}/);
    expect(whatsappShareUrl('hola mundo')).toBe('https://wa.me/?text=hola%20mundo');
  });

  it('builds a WhatsApp chat link, adding Colombia 57 to a 10-digit mobile', () => {
    expect(whatsappChatUrl('300 123 4567')).toBe('https://wa.me/573001234567');
    expect(whatsappChatUrl('+57 300 123 4567')).toBe('https://wa.me/573001234567');
  });

  it('wraps poster text by width and ellipsizes what does not fit', () => {
    const measure = (text: string) => text.length * 10;
    expect(wrapLines(measure, 'uno dos tres cuatro', 110, 3)).toEqual(['uno dos', 'tres cuatro']);
    const lines = wrapLines(measure, 'uno dos tres cuatro cinco seis siete', 80, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1].endsWith('…')).toBe(true);
  });

  it('scales photos down to 1600 px on the long side, never up', () => {
    expect(scaledSize(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(scaledSize(800, 600)).toEqual({ width: 800, height: 600 });
  });
});
