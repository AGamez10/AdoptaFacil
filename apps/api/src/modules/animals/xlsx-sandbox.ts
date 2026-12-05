import { spawn } from 'node:child_process';
import {
  BULK_IMPORT_HEADERS,
  BULK_IMPORT_MAX_ROWS,
  COMBINING_DIACRITICS,
  normalizeLabel,
} from './bulk-import.schemas';

/**
 * Run-9 R9-01 / R9-02: three guards in a row were bypassed by some other XML
 * that ExcelJS expands while loading (merged cells, validations, defined
 * names, `<col max>`…). The guard stays as a cheap first filter, but the
 * untrusted workbook is now loaded in a separate Node PROCESS with its own
 * small heap (`--max-old-space-size`) and a deadline: a crafted file exhausts
 * or stalls only that process, which dies, and the API answers 400. (A worker
 * thread is not enough: measured, ExcelJS's defined-name matrix grew a
 * worker's heap past 2 GB despite `resourceLimits`.) The child gets no
 * environment (no secrets) and only plain values for the known columns of at
 * most `BULK_IMPORT_MAX_ROWS` rows come back to the API.
 */
export const XLSX_WORKER_HEAP_MB = 160;
export const XLSX_WORKER_DEADLINE_MS = 20_000;
const MAX_CONCURRENT_WORKERS = 2;
/** A real header row is short; nothing past this column is a header. */
const MAX_HEADER_COLUMNS = 64;

/** Dates come back as ISO-8601 strings. */
export type SheetCell = string | number | boolean | null;

export type SandboxedSheet =
  | {
      kind: 'ok';
      /** Known header label → column number. */
      columns: Array<[string, number]>;
      /** Rows with any value, from row 2, up to the row cap. */
      rows: Array<{ r: number; cells: Record<string, SheetCell> }>;
      /** Every row with a value (may exceed the cap: then `rows` stops there). */
      totalRows: number;
    }
  | { kind: 'invalid' }
  | { kind: 'no_sheet' }
  | { kind: 'too_large' };

// Plain CommonJS run with `node -e`, so it works the same from `dist/` and
// under ts-jest. Its input and output travel over the IPC channel.
const WORKER_SOURCE = `
process.once('message', (workerData) => {
const send = (result) => process.send(result, () => process.exit(0));
const ExcelJS = require(workerData.exceljsPath);
const diacritics = new RegExp(workerData.diacritics.source, workerData.diacritics.flags);
const known = new Map(workerData.known);
const normalize = (v) => String(v == null ? '' : v).trim().toLowerCase().normalize('NFD').replace(diacritics, '');
const plain = (v) => {
  if (v == null) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? 'fecha inválida' : v.toISOString();
  if (typeof v !== 'object') return v;
  if (typeof v.text === 'string') return v.text;
  if (Array.isArray(v.richText)) return v.richText.map((p) => String(p && p.text != null ? p.text : '')).join('');
  if ('result' in v) return plain(v.result);
  return String(v);
};
(async () => {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(workerData.buffer));
  } catch {
    send({ kind: 'invalid' });
    return;
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    send({ kind: 'no_sheet' });
    return;
  }
  const columns = [];
  const header = sheet.getRow(1);
  for (let c = 1; c <= Math.min(header.cellCount, workerData.maxHeaderColumns); c += 1) {
    const label = known.get(normalize(header.getCell(c).value));
    if (label && !columns.some((e) => e[0] === label)) columns.push([label, c]);
  }
  const rows = [];
  let totalRows = 0;
  sheet.eachRow({ includeEmpty: false }, (row, r) => {
    if (r < 2 || row.actualCellCount === 0) return;
    totalRows += 1;
    if (totalRows > workerData.maxRows) return;
    const cells = {};
    for (const [label, c] of columns) cells[label] = plain(row.getCell(c).value);
    rows.push({ r, cells });
  });
  send({ kind: 'ok', columns, rows, totalRows });
})().catch(() => send({ kind: 'invalid' }));
});
`;

let running = 0;
const waiting: Array<() => void> = [];

async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT_WORKERS) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running += 1;
  }
  try {
    return await task();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

/** Loads the first sheet of an untrusted .xlsx in an isolated process. */
export function readSheetInSandbox(
  buffer: Buffer,
  options: { heapMb?: number; deadlineMs?: number } = {},
): Promise<SandboxedSheet> {
  const heapMb = options.heapMb ?? XLSX_WORKER_HEAP_MB;
  const deadlineMs = options.deadlineMs ?? XLSX_WORKER_DEADLINE_MS;
  return withSlot(
    () =>
      new Promise<SandboxedSheet>((resolve) => {
        let settled = false;
        const child = spawn(
          process.execPath,
          [`--max-old-space-size=${heapMb}`, '-e', WORKER_SOURCE],
          {
            // No inherited environment: no secrets, no NODE_OPTIONS that could
            // lift the heap limit.
            env: {},
            stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
            serialization: 'advanced',
          },
        );
        const finish = (result: SandboxedSheet) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (child.exitCode === null) child.kill('SIGKILL');
          resolve(result);
        };
        const timer = setTimeout(() => finish({ kind: 'too_large' }), deadlineMs);
        child.on('message', (message: SandboxedSheet) => finish(message));
        child.on('error', () => finish({ kind: 'invalid' }));
        // 'close' comes after the IPC channel drained, so an answer sent just
        // before exiting is never lost. Killed for memory (V8 aborts) or by a
        // signal: too big to read safely. Any other silent exit: not a workbook.
        child.on('close', (code, signal) =>
          finish(signal || code === 134 ? { kind: 'too_large' } : { kind: 'invalid' }),
        );
        child.send({
          buffer: new Uint8Array(buffer),
          exceljsPath: require.resolve('exceljs'),
          known: BULK_IMPORT_HEADERS.map((h) => [normalizeLabel(h), h]),
          diacritics: { source: COMBINING_DIACRITICS.source, flags: COMBINING_DIACRITICS.flags },
          maxRows: BULK_IMPORT_MAX_ROWS,
          maxHeaderColumns: MAX_HEADER_COLUMNS,
        });
      }),
  );
}
