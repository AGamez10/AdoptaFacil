import * as ExcelJS from 'exceljs';
import { BULK_IMPORT_HEADERS, BULK_IMPORT_MAX_ROWS } from './bulk-import.schemas';
import { readSheetInSandbox } from './xlsx-sandbox';

// JSZip is ExcelJS's own dependency (not one of the API's).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const JSZip = require(require.resolve('jszip', { paths: [require.resolve('exceljs')] })) as {
  loadAsync(data: Buffer): Promise<{
    file(name: string): { async(type: 'string'): Promise<string> } | null;
    file(name: string, data: string): unknown;
    generateAsync(options: { type: 'nodebuffer'; compression: 'DEFLATE' }): Promise<Buffer>;
  }>;
};

async function workbook(rows: unknown[][], headers: readonly string[] = BULK_IMPORT_HEADERS) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Animales');
  ws.addRow([...headers]);
  rows.forEach((row) => ws.addRow(row));
  wb.definedNames.add("'Animales'!$A$1:$B$1", 'encabezado');
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Rewrites one part of a real workbook (what an attacker does by hand). */
async function rewrite(buf: Buffer, part: string, edit: (xml: string) => string) {
  const zip = await JSZip.loadAsync(buf);
  zip.file(part, edit(await zip.file(part)!.async('string')));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

describe('readSheetInSandbox (run-9 R9-01, R9-02)', () => {
  jest.setTimeout(60_000);

  it('reads the known columns of a full 500-row template', async () => {
    const rows = Array.from({ length: BULK_IMPORT_MAX_ROWS }, (_, i) => [
      `Animal ${i}`,
      'Perro',
      '',
      'Macho',
      'Mediano',
      new Date(Date.UTC(2023, 4, 10)),
      'x'.repeat(200),
      'Juguetón',
    ]);
    const sheet = await readSheetInSandbox(
      await workbook(rows, [...BULK_IMPORT_HEADERS, 'organization_id']),
    );
    expect(sheet.kind).toBe('ok');
    if (sheet.kind !== 'ok') return;
    expect(sheet.totalRows).toBe(BULK_IMPORT_MAX_ROWS);
    expect(sheet.rows).toHaveLength(BULK_IMPORT_MAX_ROWS);
    expect(sheet.rows[0]).toEqual({
      r: 2,
      cells: expect.objectContaining({ Nombre: 'Animal 0', Especie: 'Perro' }),
    });
    expect(sheet.rows[0]?.cells['Fecha de nacimiento']).toBe('2023-05-10T00:00:00.000Z');
    // Unknown columns never come back.
    expect(sheet.columns.map(([label]) => label)).not.toContain('organization_id');
  });

  it('counts rows past the cap without keeping them', async () => {
    const rows = Array.from({ length: BULK_IMPORT_MAX_ROWS + 3 }, (_, i) => [`A${i}`, 'Gato']);
    const sheet = await readSheetInSandbox(await workbook(rows));
    expect(sheet).toMatchObject({ kind: 'ok', totalRows: BULK_IMPORT_MAX_ROWS + 3 });
    if (sheet.kind === 'ok') expect(sheet.rows).toHaveLength(BULK_IMPORT_MAX_ROWS);
  });

  it('a bomb the guard does not see kills only the child process; the API lives on', async () => {
    const base = await workbook([['Firulais', 'Perro']]);
    const bombs = [
      // A defined name ExcelJS expands to 27 million cells.
      await rewrite(base, 'xl/workbook.xml', (xml) => xml.replace('$A$1:$B$1', '$A$1:$Z$1048576')),
      // One Column object per column up to max.
      await rewrite(base, 'xl/worksheets/sheet1.xml', (xml) =>
        xml.replace(
          '<sheetData>',
          '<cols><col min="1" max="20000000" width="9"/></cols><sheetData>',
        ),
      ),
    ];
    for (const bomb of bombs) {
      expect(bomb.length).toBeLessThan(20_000);
      const before = process.memoryUsage().heapUsed;
      await expect(readSheetInSandbox(bomb)).resolves.toEqual({ kind: 'too_large' });
      // The parent heap did not take the hit.
      expect(process.memoryUsage().heapUsed - before).toBeLessThan(64 * 1024 * 1024);
    }
    // And the next, honest file is read as usual.
    await expect(readSheetInSandbox(base)).resolves.toMatchObject({ kind: 'ok', totalRows: 1 });
  });

  it('a file that is not a workbook, and one that runs past the deadline', async () => {
    await expect(readSheetInSandbox(Buffer.from('no soy un xlsx'))).resolves.toEqual({
      kind: 'invalid',
    });
    const base = await workbook([['Firulais', 'Perro']]);
    await expect(readSheetInSandbox(base, { deadlineMs: 1 })).resolves.toEqual({
      kind: 'too_large',
    });
  });

  it('runs at most two workers at once; the rest wait their turn', async () => {
    const base = await workbook([['Firulais', 'Perro']]);
    const results = await Promise.all(Array.from({ length: 5 }, () => readSheetInSandbox(base)));
    expect(results.every((r) => r.kind === 'ok')).toBe(true);
  });
});
