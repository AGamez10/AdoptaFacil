import * as ExcelJS from 'exceljs';
import { deflateRawSync } from 'node:zlib';
import {
  assertXlsxExpandsWithin,
  expandedRangeCells,
  XLSX_MAX_RANGE_CELLS,
  XLSX_MAX_UNCOMPRESSED_BYTES,
  XlsxMalformedError,
  XlsxTooLargeError,
} from './xlsx-guard';

/** Minimal one-entry ZIP whose headers DECLARE `declaredSize` (may lie). */
function zipWith(content: Buffer, declaredSize = content.length): Buffer {
  const name = Buffer.from('xl/worksheets/sheet1.xml');
  const data = deflateRawSync(content);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(declaredSize, 22);
  local.writeUInt16LE(name.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(data.length, 20);
  cd.writeUInt32LE(declaredSize, 24);
  cd.writeUInt16LE(name.length, 28);
  cd.writeUInt32LE(0, 42);
  const cdOffset = local.length + name.length + data.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length + name.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, name, data, cd, name, eocd]);
}

describe('assertXlsxExpandsWithin (audit run-2 S-05)', () => {
  it('accepts a real 500-row workbook made by ExcelJS (regression)', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Animales');
    ws.addRow(['Nombre', 'Especie', 'Sexo', 'Tamaño', 'Descripción']);
    for (let i = 0; i < 500; i += 1) {
      ws.addRow([
        `Animal ${i}`,
        'Perro',
        'Hembra',
        'Mediano',
        'Muy juguetona y cariñosa '.repeat(4),
      ]);
    }
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const total = assertXlsxExpandsWithin(buf);
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThan(XLSX_MAX_UNCOMPRESSED_BYTES / 4);
  });

  it('rejects a zip bomb: ~100 KB on disk that expands past the limit', () => {
    const bomb = zipWith(Buffer.alloc(XLSX_MAX_UNCOMPRESSED_BYTES + 1, 0x20));
    expect(bomb.length).toBeLessThan(200 * 1024);
    expect(() => assertXlsxExpandsWithin(bomb)).toThrow(XlsxTooLargeError);
  });

  it('does not trust the declared size: a bomb that lies (declares 10 bytes) is still caught', () => {
    const liar = zipWith(Buffer.alloc(XLSX_MAX_UNCOMPRESSED_BYTES + 1, 0x20), 10);
    expect(() => assertXlsxExpandsWithin(liar)).toThrow(XlsxTooLargeError);
  });

  it('accepts exactly the limit and rejects one byte more', () => {
    expect(assertXlsxExpandsWithin(zipWith(Buffer.alloc(1000)), 1000)).toBe(1000);
    expect(() => assertXlsxExpandsWithin(zipWith(Buffer.alloc(1001)), 1000)).toThrow(
      XlsxTooLargeError,
    );
  });

  it('rejects something that is not a zip', () => {
    expect(() => assertXlsxExpandsWithin(Buffer.from('no soy un excel, soy texto plano'))).toThrow(
      XlsxMalformedError,
    );
  });

  describe('audit run-4 F1: EOCD entry count that hides entries', () => {
    /** Rebuilds `zip` adding one extra deflated entry; `declaredCount` lets the EOCD lie. */
    function withHiddenEntry(zip: Buffer, payload: Buffer, honestCount: boolean): Buffer {
      const eocdAt = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      const count = zip.readUInt16LE(eocdAt + 10);
      const cdSize = zip.readUInt32LE(eocdAt + 12);
      const cdOffset = zip.readUInt32LE(eocdAt + 16);
      const body = zip.subarray(0, cdOffset);
      const cd = zip.subarray(cdOffset, cdOffset + cdSize);
      const name = Buffer.from('docProps/pad.xml');
      const data = deflateRawSync(payload);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(8, 8);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(payload.length, 22);
      local.writeUInt16LE(name.length, 26);
      const extraCd = Buffer.alloc(46);
      extraCd.writeUInt32LE(0x02014b50, 0);
      extraCd.writeUInt16LE(8, 10);
      extraCd.writeUInt32LE(data.length, 20);
      extraCd.writeUInt32LE(payload.length, 24);
      extraCd.writeUInt16LE(name.length, 28);
      extraCd.writeUInt32LE(body.length, 42);
      const newBody = Buffer.concat([body, local, name, data]);
      const newCd = Buffer.concat([cd, extraCd, name]);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      const declared = honestCount ? count + 1 : count;
      eocd.writeUInt16LE(declared, 8);
      eocd.writeUInt16LE(declared, 10);
      eocd.writeUInt32LE(newCd.length, 12);
      eocd.writeUInt32LE(newBody.length, 16);
      return Buffer.concat([newBody, newCd, eocd]);
    }

    async function realWorkbook(): Promise<Buffer> {
      const wb = new ExcelJS.Workbook();
      wb.addWorksheet('Animales').addRow(['Nombre', 'Especie']);
      return Buffer.from(await wb.xlsx.writeBuffer());
    }

    it('rejects a 30 MiB entry hidden by an under-declared EOCD count (reproduction)', async () => {
      const attack = withHiddenEntry(
        await realWorkbook(),
        Buffer.alloc(30 * 1024 * 1024, 0x61),
        false,
      );
      expect(attack.length).toBeLessThan(100 * 1024);
      expect(() => assertXlsxExpandsWithin(attack)).toThrow(XlsxTooLargeError);
    });

    it('control: the same entry with an honest count is rejected for size', async () => {
      const honest = withHiddenEntry(
        await realWorkbook(),
        Buffer.alloc(30 * 1024 * 1024, 0x61),
        true,
      );
      expect(() => assertXlsxExpandsWithin(honest)).toThrow(XlsxTooLargeError);
    });

    it('rejects even a tiny hidden entry (count mismatch), but accepts it when declared', async () => {
      const base = await realWorkbook();
      expect(() =>
        assertXlsxExpandsWithin(withHiddenEntry(base, Buffer.from('<x/>'), false)),
      ).toThrow(XlsxMalformedError);
      expect(
        assertXlsxExpandsWithin(withHiddenEntry(base, Buffer.from('<x/>'), true)),
      ).toBeGreaterThan(0);
    });

    it('rejects a central directory that does not end at the EOCD (shifted offsets)', async () => {
      const base = await realWorkbook();
      const shifted = Buffer.concat([Buffer.alloc(64), base]);
      expect(() => assertXlsxExpandsWithin(shifted)).toThrow(XlsxMalformedError);
    });
  });

  describe('audit run-final M7: EOCD disk fields that switch JSZip to a hidden ZIP64 directory', () => {
    /** JSZip as ExcelJS loads it (it is ExcelJS's dependency, not ours). */
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const JSZip = require(require.resolve('jszip', { paths: [require.resolve('exceljs')] })) as {
      loadAsync(data: Buffer): Promise<{ files: Record<string, unknown> }>;
    };

    async function realWorkbook(): Promise<Buffer> {
      const wb = new ExcelJS.Workbook();
      wb.addWorksheet('Animales').addRow(['Nombre', 'Especie']);
      return Buffer.from(await wb.xlsx.writeBuffer());
    }

    /**
     * [entries][bomb][HIDDEN CD = real + bomb][gap][BENIGN CD = real, last
     * comment = ZIP64 EOCD record + locator][EOCD: honest about the benign CD,
     * `diskNumber` = 0xFFFF]. The old guard measured only the benign CD.
     */
    function zip64Attack(zip: Buffer, payload: Buffer, diskNumber: number): Buffer {
      const eocdAt = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      const count = zip.readUInt16LE(eocdAt + 10);
      const cdSize = zip.readUInt32LE(eocdAt + 12);
      const cdOffset = zip.readUInt32LE(eocdAt + 16);
      const body = zip.subarray(0, cdOffset);
      const cd = Buffer.from(zip.subarray(cdOffset, cdOffset + cdSize));
      const name = Buffer.from('docProps/pad.xml');
      const data = deflateRawSync(payload);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(8, 8);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(payload.length, 22);
      local.writeUInt16LE(name.length, 26);
      const bombCd = Buffer.alloc(46);
      bombCd.writeUInt32LE(0x02014b50, 0);
      bombCd.writeUInt16LE(8, 10);
      bombCd.writeUInt32LE(data.length, 20);
      bombCd.writeUInt32LE(payload.length, 24);
      bombCd.writeUInt16LE(name.length, 28);
      bombCd.writeUInt32LE(body.length, 42);
      const newBody = Buffer.concat([body, local, name, data]);
      const hiddenOffset = newBody.length;
      const hiddenCd = Buffer.concat([cd, bombCd, name]);
      const gap = Buffer.alloc(4);
      const benignOffset = hiddenOffset + hiddenCd.length + gap.length;

      // Last benign record gets a 76-byte comment: ZIP64 EOCD record + locator.
      let last = 0;
      for (let p = 0; p < cd.length;) {
        last = p;
        p += 46 + cd.readUInt16LE(p + 28) + cd.readUInt16LE(p + 30) + cd.readUInt16LE(p + 32);
      }
      cd.writeUInt16LE(76, last + 32);
      const zip64At = benignOffset + cd.length;
      const eocdPos = zip64At + 76;
      const record = Buffer.alloc(56);
      record.writeUInt32LE(0x06064b50, 0);
      record.writeBigUInt64LE(44n, 4);
      record.writeBigUInt64LE(BigInt(count + 1), 24);
      record.writeBigUInt64LE(BigInt(count + 1), 32);
      // Tuned so JSZip sees no "extra bytes" before the directory.
      record.writeBigUInt64LE(BigInt(eocdPos - hiddenOffset - 20 - 12 - 44), 40);
      record.writeBigUInt64LE(BigInt(hiddenOffset), 48);
      const locator = Buffer.alloc(20);
      locator.writeUInt32LE(0x07064b50, 0);
      locator.writeBigUInt64LE(BigInt(zip64At), 8);
      locator.writeUInt32LE(1, 16);
      const benignCd = Buffer.concat([cd, record, locator]);

      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(diskNumber, 4);
      eocd.writeUInt16LE(count, 8);
      eocd.writeUInt16LE(count, 10);
      eocd.writeUInt32LE(benignCd.length, 12);
      eocd.writeUInt32LE(benignOffset, 16);
      return Buffer.concat([newBody, hiddenCd, gap, benignCd, eocd]);
    }

    it('rejects the bypass, which JSZip really reads as a hidden 30 MiB entry (reproduction)', async () => {
      const attack = zip64Attack(
        await realWorkbook(),
        Buffer.alloc(30 * 1024 * 1024, 0x61),
        0xffff,
      );
      expect(attack.length).toBeLessThan(100 * 1024);
      // The fixture is real: ExcelJS's JSZip follows the ZIP64 record to the bomb.
      const seen = await JSZip.loadAsync(attack);
      expect(Object.keys(seen.files)).toContain('docProps/pad.xml');
      expect(() => assertXlsxExpandsWithin(attack)).toThrow(XlsxMalformedError);
    });

    it('control: without the sentinel JSZip stays on the measured directory', async () => {
      const control = zip64Attack(await realWorkbook(), Buffer.from('<x/>'), 0);
      const seen = await JSZip.loadAsync(control);
      expect(Object.keys(seen.files)).not.toContain('docProps/pad.xml');
    });

    it.each([
      ['disk number (+4)', 4, 0xffff],
      ['disk number (+4) not zero', 4, 1],
      ['central directory disk (+6)', 6, 0xffff],
      ['entries on this disk (+8)', 8, 0xffff],
    ])('rejects a sentinel or multi-disk value in the %s', async (_label, at, value) => {
      const zip = await realWorkbook();
      const eocdAt = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      expect(assertXlsxExpandsWithin(zip)).toBeGreaterThan(0);
      const tampered = Buffer.from(zip);
      tampered.writeUInt16LE(value, eocdAt + at);
      expect(() => assertXlsxExpandsWithin(tampered)).toThrow(XlsxMalformedError);
    });

    it('rejects a second end-of-directory signature hidden in the trailing comment', async () => {
      const zip = await realWorkbook();
      const eocdAt = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      const comment = Buffer.from([0x50, 0x4b, 0x05, 0x06, 0, 0]);
      const withComment = Buffer.concat([zip, comment]);
      withComment.writeUInt16LE(comment.length, eocdAt + 20);
      expect(() => assertXlsxExpandsWithin(withComment)).toThrow(XlsxMalformedError);
    });
  });

  describe('run-6 R6-02: merged and validated ranges that ExcelJS expands cell by cell', () => {
    const sheet = (inner: string) =>
      Buffer.from(`<?xml version="1.0"?><worksheet><sheetData/>${inner}</worksheet>`, 'utf8');

    it('rejects the 6 KB mergeCell bomb, however the range is written', () => {
      for (const inner of [
        '<mergeCells count="1"><mergeCell ref="A2:Z200000"/></mergeCells>',
        "<mergeCells><mergeCell ref='$A$2:$Z$200000'/></mergeCells>",
        // Character references and a `>` inside another attribute value.
        '<mergeCells><mergeCell x="a>b" ref="&#65;2:&#x5A;200000"/></mergeCells>',
        '<mergeCells><x:mergeCell ref="A1:A30000"/></mergeCells>',
        '<dataValidations count="1"><dataValidation type="list" sqref="B2:B5 A1:Z100000"/></dataValidations>',
        // Not a plain A1 reference: never trusted.
        '<mergeCells><mergeCell ref="A:Z"/></mergeCells>',
      ]) {
        expect(() => assertXlsxExpandsWithin(zipWith(sheet(inner)))).toThrow(XlsxTooLargeError);
      }
    });

    it('adds every range of the file and keeps a normal sheet', () => {
      expect(expandedRangeCells('<mergeCell ref="A1:B2"/><mergeCell ref="C3"/>')).toBe(5);
      expect(expandedRangeCells('<mergeCells count="2">')).toBe(0);
      const many = Array.from({ length: 200 }, (_, i) => `<mergeCell ref="A${i + 2}:J${i + 2}"/>`);
      const inner = `<mergeCells>${many.join('')}</mergeCells>`;
      expect(expandedRangeCells(inner)).toBe(2000);
      expect(2000).toBeLessThan(XLSX_MAX_RANGE_CELLS);
      expect(() => assertXlsxExpandsWithin(zipWith(sheet(inner)))).not.toThrow();
    });

    it('run-8 R8-02: rejects a defined-name range in xl/workbook.xml, however it is written', () => {
      const book = (inner: string) =>
        Buffer.from(
          `<?xml version="1.0"?><workbook><definedNames>${inner}</definedNames></workbook>`,
        );
      for (const inner of [
        '<definedName name="x">Hoja1!$A$1:$Z$200000</definedName>',
        '<definedName name="x" localSheetId="0">\'Mi, hoja\'!A1:Z200000</definedName>',
        '<x:definedName name="x">Hoja1!A1:B2,Hoja1!A1:Z200000</x:definedName>',
        '<definedName name="x">Hoja1!&#65;1:Z2<!-- -->00000</definedName>',
        '<definedName name="x"><![CDATA[Hoja1!A1:Z200000]]></definedName>',
        '<definedName name="x">A1:A99999999</definedName>',
      ]) {
        expect(() => assertXlsxExpandsWithin(zipWith(book(inner)))).toThrow(XlsxTooLargeError);
      }
      // What ExcelJS does not expand (whole rows or columns, errors) counts as nothing.
      expect(
        expandedRangeCells(
          '<definedName name="_xlnm.Print_Titles">Hoja1!$1:$1,Hoja1!$A:$A</definedName>' +
            '<definedName name="f">OFFSET(Hoja1!$A$1,0,0)</definedName>' +
            '<definedName name="e">Hoja1!#REF!</definedName>' +
            '<definedName name="_xlnm._FilterDatabase" hidden="1">Hoja1!$A$1:$J$501</definedName>',
        ),
      ).toBe(5011); // 1 cell for the A1 inside OFFSET(…), which ExcelJS takes as a range
    });

    it('run-9 R9-01: a defined-name range with characters around it, or split by a comment, still counts', () => {
      const book = (inner: string) =>
        Buffer.from(
          `<?xml version="1.0"?><workbook><definedNames>${inner}</definedNames></workbook>`,
        );
      for (const inner of [
        '<definedName name="x">Animales!$A$1:$Z$1048576x</definedName>',
        '<definedName name="x">Animales!x$A$1:$Z$1048576</definedName>',
        '<definedName name="x">Animales!$A$1:$Z$1048576:$A$1</definedName>',
        '<definedName name="x"><!-- </definedName> -->Animales!$A$1:$Z$1048576</definedName>',
        '<definedName name="x">Animales!$A$1:$<!-- -->Z$1048576</definedName>',
      ]) {
        expect(() => assertXlsxExpandsWithin(zipWith(book(inner)))).toThrow(XlsxTooLargeError);
      }
    });

    it("run-9 R9-02: a <col> past Excel's last column is refused; a full-width one is fine", () => {
      const sheetWith = (cols: string) =>
        Buffer.from(`<?xml version="1.0"?><worksheet><cols>${cols}</cols><sheetData/></worksheet>`);
      for (const cols of [
        '<col min="1" max="20000000" width="9"/>',
        "<col min='1' max='16385'/>",
        '<col min="1" max="&#50;0000000"/>',
        '<x:col min="1" max="-1"/>',
      ]) {
        expect(() => assertXlsxExpandsWithin(zipWith(sheetWith(cols)))).toThrow(XlsxTooLargeError);
      }
      expect(() =>
        assertXlsxExpandsWithin(zipWith(sheetWith('<col min="1" max="16384" width="9"/>'))),
      ).not.toThrow();
      expect(expandedRangeCells('<cols><col min="2" max="3"/></cols>')).toBe(0);
    });

    it('run-8 R8-02: the 6 KB defined-name bomb is caught before ExcelJS, a normal one loads', async () => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Animales');
      ws.addRow(['Nombre', 'Especie']);
      wb.definedNames.add("'Animales'!$A$1:$B$1", 'encabezado');
      const ok = Buffer.from(await wb.xlsx.writeBuffer());
      expect(ok.toString('latin1')).not.toContain('A1:Z200000');
      expect(() => assertXlsxExpandsWithin(ok)).not.toThrow();
      const loaded = new ExcelJS.Workbook();
      await loaded.xlsx.load(ok as unknown as ExcelJS.Buffer);
      expect(loaded.definedNames.getRanges('encabezado').ranges).toHaveLength(1);

      // JSZip is ExcelJS's own dependency (not one of the API's).
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const JSZip = require(require.resolve('jszip', { paths: [require.resolve('exceljs')] })) as {
        loadAsync(data: Buffer): Promise<{
          file(name: string): { async(type: 'string'): Promise<string> } | null;
          file(name: string, data: string): unknown;
          generateAsync(options: { type: 'nodebuffer'; compression: 'DEFLATE' }): Promise<Buffer>;
        }>;
      };
      const zip = await JSZip.loadAsync(ok);
      const xml = await zip.file('xl/workbook.xml')!.async('string');
      zip.file('xl/workbook.xml', xml.replace('$A$1:$B$1', '$A$1:$Z$200000'));
      const bomb = Buffer.from(
        await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
      );
      expect(bomb.length).toBeLessThan(20_000);
      expect(() => assertXlsxExpandsWithin(bomb)).toThrow(XlsxTooLargeError);
    });

    it('a real ExcelJS workbook with a merged header still loads', async () => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Animales');
      ws.addRow(['Nombre', 'Especie']);
      ws.mergeCells('A1:B1');
      const buf = Buffer.from(await wb.xlsx.writeBuffer());
      expect(() => assertXlsxExpandsWithin(buf)).not.toThrow();
    });
  });
});
