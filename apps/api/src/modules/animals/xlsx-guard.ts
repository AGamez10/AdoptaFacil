import { inflateRawSync } from 'node:zlib';

/**
 * Auditoría run-2 S-05: un .xlsx es un ZIP. Un archivo de pocos MB (dentro del
 * tope de subida) puede expandirse a cientos de MB de XML y agotar la memoria
 * de la API al cargarlo con ExcelJS (medido: 6,35 MB → sin memoria con 1 GB de
 * heap). Antes de entregarlo a ExcelJS se descomprime cada entrada con un tope
 * REAL de salida (`maxOutputLength` de zlib), sin confiar en los tamaños que
 * declara el propio ZIP (un atacante puede mentir en ellos).
 *
 * La plantilla de 500 filas pesa ~1 MB descomprimida: 20 MB deja mucho margen.
 */
export const XLSX_MAX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024;
const MAX_ENTRIES = 1000;

/**
 * Run-6 R6-02: ExcelJS turns every cell of a `<mergeCell ref>` and of a
 * `<dataValidation sqref>` range into an object while loading. One
 * `<mergeCell ref="A2:Z200000"/>` (a 6 KB upload) is 5 million cells and
 * exhausts the API's memory. The template has neither; a real sheet of 500
 * rows stays far below this cap.
 */
export const XLSX_MAX_RANGE_CELLS = 20_000;
// Run-8 R8-02: `<definedName>` ranges count too (see `definedNameCells`).

export class XlsxTooLargeError extends Error {}
export class XlsxMalformedError extends Error {}

const EOCD_SIG = 0x06054b50;
const EOCD_SIG_BYTES = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

function findEndOfCentralDirectory(buf: Buffer): number {
  const min = Math.max(0, buf.length - (22 + 0xffff));
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  throw new XlsxMalformedError('no end of central directory');
}

/** Throws {@link XlsxTooLargeError} / {@link XlsxMalformedError}; returns the real total. */
export function assertXlsxExpandsWithin(
  buf: Buffer,
  maxBytes: number = XLSX_MAX_UNCOMPRESSED_BYTES,
): number {
  if (buf.length < 22) throw new XlsxMalformedError('too short');
  const eocd = findEndOfCentralDirectory(buf);
  const diskNumber = buf.readUInt16LE(eocd + 4);
  const cdStartDisk = buf.readUInt16LE(eocd + 6);
  const entriesOnDisk = buf.readUInt16LE(eocd + 8);
  const entries = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const commentLen = buf.readUInt16LE(eocd + 20);
  // ZIP64 is never produced for a sheet of this size. Auditoría run-final M7:
  // JSZip pasa a ZIP64 (y toma el directorio central de OTRO registro, que
  // busca por firma) si CUALQUIERA de los seis campos del EOCD es centinela,
  // incluidos el número de disco (+4), el disco del directorio (+6) y las
  // entradas en este disco (+8). Se exige un ZIP de un solo disco, sin
  // centinelas, para que JSZip lea exactamente el directorio que aquí se mide.
  if (
    diskNumber !== 0 ||
    cdStartDisk !== 0 ||
    entriesOnDisk !== entries ||
    entries === 0xffff ||
    cdOffset === 0xffffffff ||
    cdSize === 0xffffffff
  ) {
    throw new XlsxMalformedError('zip64 or multi-disk');
  }
  // El EOCD debe ser el último registro: su comentario llega justo al final y
  // no hay otra firma de EOCD después (JSZip toma la última que encuentra).
  if (eocd + 22 + commentLen !== buf.length || buf.indexOf(EOCD_SIG_BYTES, eocd + 1) !== -1) {
    throw new XlsxMalformedError('ambiguous end of central directory');
  }
  if (entries > MAX_ENTRIES) throw new XlsxTooLargeError('too many entries');
  // Auditoría run-4 F1: el conteo del EOCD lo controla quien sube el archivo.
  // JSZip (lo que usa ExcelJS) NO lo usa: recorre el directorio central por
  // firma y, si `cdOffset + cdSize` no coincide con el EOCD, desplaza todos los
  // offsets ("datos antepuestos"). Por eso aquí se exige un ZIP sin ambigüedad:
  // directorio central pegado al EOCD, y se miden TODOS los registros que haya
  // físicamente (por firma), no los que declara el conteo.
  if (cdOffset + cdSize !== eocd) throw new XlsxMalformedError('central directory mismatch');

  let total = 0;
  let rangeCells = 0;
  let seen = 0;
  let p = cdOffset;
  while (p + 4 <= buf.length && buf.readUInt32LE(p) === CD_SIG) {
    seen += 1;
    if (seen > MAX_ENTRIES) throw new XlsxTooLargeError('too many entries');
    if (p + 46 > eocd) throw new XlsxMalformedError('bad central directory');
    const method = buf.readUInt16LE(p + 10);
    const compressedSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    p += 46 + nameLen + extraLen + commentLen;

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOCAL_SIG) {
      throw new XlsxMalformedError('bad local header');
    }
    const start =
      localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const end = start + compressedSize;
    if (end > buf.length) throw new XlsxMalformedError('truncated entry');
    const remaining = maxBytes - total;

    let content: Buffer;
    if (method === 0) {
      content = buf.subarray(start, end);
      total += compressedSize;
    } else if (method === 8) {
      try {
        // +1 so "exactly at the limit" is distinguishable from "over it".
        content = inflateRawSync(buf.subarray(start, end), {
          maxOutputLength: remaining + 1,
        });
        total += content.length;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
          throw new XlsxTooLargeError('expands over the limit');
        }
        throw new XlsxMalformedError('bad deflate data');
      }
    } else {
      throw new XlsxMalformedError(`unsupported compression ${method}`);
    }
    if (total > maxBytes) throw new XlsxTooLargeError('expands over the limit');
    // Every entry, whatever its name: the workbook's relationships decide which
    // part is a sheet, so a sheet can live under any path.
    rangeCells += expandedRangeCells(content.toString('latin1'));
    if (rangeCells > XLSX_MAX_RANGE_CELLS) {
      throw new XlsxTooLargeError('merged, validated or named ranges over the limit');
    }
  }
  if (p !== eocd || seen !== entries) {
    throw new XlsxMalformedError('central directory entry count mismatch');
  }
  return total;
}

/**
 * Each `[tag, attribute]` pair whose value ExcelJS expands cell by cell. The
 * attributes are matched with their quotes, so a `>` inside a value never ends
 * the tag; and every occurrence of the attribute in the tag counts.
 */
const RANGE_ATTRIBUTES: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [
    /<(?:[\w.-]+:)?mergeCell((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/g,
    /(?:^|\s)ref\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
  ],
  [
    /<(?:[\w.-]+:)?dataValidation((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/g,
    /(?:^|\s)sqref\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
  ],
];

/** XML attribute text as the parser sees it (character references decoded). */
function decodeXmlAttribute(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function columnNumber(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

/** Cells in one `A1` or `A1:B2` reference; anything else counts as unbounded. */
function cellsInRef(ref: string): number {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})(?::\$?([A-Za-z]{1,3})\$?(\d{1,7}))?$/.exec(ref);
  if (!m) return Number.POSITIVE_INFINITY;
  if (!m[3]) return 1;
  const cols = Math.abs(columnNumber(m[3]) - columnNumber(m[1])) + 1;
  const rows = Math.abs(Number(m[4]) - Number(m[2])) + 1;
  return cols * rows;
}

/**
 * Run-8 R8-02: a workbook-level `<definedName>` (in `xl/workbook.xml`) is
 * expanded cell by cell too, and its range is the element's TEXT, not an
 * attribute: `<definedName name="x">Hoja1!$A$1:$Z$200000</definedName>`.
 */
const DEFINED_NAME =
  /<(?:[\w.-]+:)?definedName(?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*>([\s\S]*?)<\/(?:[\w.-]+:)?definedName\s*>/g;

/** Any `A1` or `A1:B2` shaped run inside an item, wherever it is (run-9
 *  R9-01: ExcelJS skips characters it does not understand around a range, so
 *  a trailing `x` or a third `:A1` part must not hide it). Too many letters or
 *  digits count as unbounded in `cellsInRef`. */
const RANGE_RUN = /\$?[A-Za-z]+\$?\d+(?::\$?[A-Za-z]+\$?\d+)?/g;

/** Run-9 R9-02: ExcelJS creates one object per column up to `<col max>`. */
const COL_TAG = /<(?:[\w.-]+:)?col((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/g;
const COL_BOUND = /(?:^|\s)(min|max)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
/** Excel's last column (XFD). */
const MAX_SHEET_COLUMNS = 16_384;

/** Whether some `<col>` reaches past Excel's last column (or is malformed). */
function hasUnboundedColumns(xml: string): boolean {
  for (const tag of xml.matchAll(COL_TAG)) {
    for (const bound of (tag[1] ?? '').matchAll(COL_BOUND)) {
      const value = decodeXmlAttribute(bound[2] ?? bound[3] ?? '').trim();
      if (!/^\d{1,5}$/.test(value) || Number(value) > MAX_SHEET_COLUMNS) return true;
    }
  }
  return false;
}

/** Splits the defined-name text on commas outside a quoted sheet name. */
function definedNameItems(text: string): string[] {
  const items: string[] = [];
  let current = '';
  let quoted = false;
  for (const ch of text) {
    if (ch === "'") quoted = !quoted;
    if (ch === ',' && !quoted) {
      items.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  items.push(current);
  return items;
}

/** Cells ExcelJS creates for one defined name. Formulas, whole rows or
 *  columns and errors are not expanded by ExcelJS, so they count as 0. */
function definedNameCells(inner: string): number {
  // As the XML parser joins it: comments dropped, CDATA kept, entities decoded.
  const text = decodeXmlAttribute(
    inner
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<[^>]*>/g, ''),
  );
  let cells = 0;
  for (const item of definedNameItems(text)) {
    const ref = item.trim().replace(/^(?:'(?:[^']|'')*'|[^!']*)!/, '');
    for (const run of ref.matchAll(RANGE_RUN)) {
      cells += cellsInRef(run[0]);
      if (cells > XLSX_MAX_RANGE_CELLS) return cells;
    }
  }
  return cells;
}

/** How many cells ExcelJS would create for the merges, validations and
 *  defined names in `xml`. */
export function expandedRangeCells(source: string): number {
  // Comments are not content: a `</definedName>` inside one must not end the
  // element early (run-9 R9-01).
  const xml = source.replace(/<!--[\s\S]*?-->/g, '');
  if (hasUnboundedColumns(xml)) return Number.POSITIVE_INFINITY;
  let cells = 0;
  for (const name of xml.matchAll(DEFINED_NAME)) {
    cells += definedNameCells(name[1] ?? '');
    if (cells > XLSX_MAX_RANGE_CELLS) return cells;
  }
  for (const [tags, values] of RANGE_ATTRIBUTES) {
    for (const tag of xml.matchAll(tags)) {
      for (const match of (tag[1] ?? '').matchAll(values)) {
        const value = decodeXmlAttribute(match[1] ?? match[2] ?? '').trim();
        for (const ref of value.split(/\s+/).filter(Boolean)) {
          cells += cellsInRef(ref);
          if (cells > XLSX_MAX_RANGE_CELLS) return cells;
        }
      }
    }
  }
  return cells;
}
