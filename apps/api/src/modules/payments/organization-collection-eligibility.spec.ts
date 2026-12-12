import { colombiaMonthStart } from './organization-collection-eligibility.service';

describe('colombiaMonthStart', () => {
  it('is midnight of the 1st in Colombia (05:00 UTC)', () => {
    expect(colombiaMonthStart(new Date('2026-12-12T18:00:00Z')).toISOString()).toBe(
      '2026-12-01T05:00:00.000Z',
    );
  });

  it('late on the last day in Colombia is still that month, even if UTC already rolled over', () => {
    // 2026-12-01 03:00 UTC = 2026-11-30 22:00 in Colombia.
    expect(colombiaMonthStart(new Date('2026-12-01T03:00:00Z')).toISOString()).toBe(
      '2026-11-01T05:00:00.000Z',
    );
  });

  it('handles January', () => {
    expect(colombiaMonthStart(new Date('2027-01-01T05:00:00Z')).toISOString()).toBe(
      '2027-01-01T05:00:00.000Z',
    );
  });
});
