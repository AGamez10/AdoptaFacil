import { Worker } from 'node:worker_threads';
import { Injectable, Logger } from '@nestjs/common';
import type { DocumentTextPort } from './document-text.port';

/** Páginas que se leen como máximo: el RUT ocupa 1-3 y el certificado de
 *  Cámara rara vez pasa de 8. Limita el costo de un PDF malicioso. */
const MAX_PAGES = 10;
/** Por debajo de esto el PDF es una imagen escaneada sin capa de texto. */
const MIN_TEXT_LENGTH = 40;
/**
 * Auditoría run-final M8: el número de páginas no acota lo que cuesta leer un
 * PDF. Un flujo FlateDecode de pocos cientos de KB se infla a cientos de MB y
 * pdf.js lo procesa entero (medido: 0,5 MB subidos → 26 s de CPU). La lectura
 * corre aislada en un hilo con tope de memoria y de tiempo; si se pasa, se
 * corta y el documento queda como "no se pudo leer" (lo revisa una persona,
 * igual que un escaneo). Un RUT o un certificado reales se leen en
 * milisegundos.
 */
const PARSE_TIMEOUT_MS = 8_000;
const WORKER_HEAP_MB = 256;
/** Lecturas simultáneas como máximo: el resto espera turno. */
const MAX_CONCURRENT_PARSES = 2;

const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
const { PDFParse } = require(workerData.modulePath);
(async () => {
  const parser = new PDFParse({
    data: workerData.data,
    isEvalSupported: false,
    disableFontFace: true,
    stopAtErrors: false,
  });
  try {
    const result = await parser.getText({ first: workerData.maxPages });
    parentPort.postMessage({ ok: true, text: result.text || '' });
  } catch (error) {
    parentPort.postMessage({ ok: false, name: (error && error.name) || 'Error' });
  } finally {
    await parser.destroy().catch(() => undefined);
  }
})();
`;

type WorkerResult = { ok: true; text: string } | { ok: false; name: string };

/**
 * Lee la capa de texto de los PDF que generan la DIAN y las Cámaras de Comercio.
 * No hace OCR de imágenes: un escaneo devuelve `null` y el revisor decide a mano.
 * TODO(client): OCR de fotos (tesseract con datos de idioma locales) si el piloto
 * muestra muchos escaneos; se agrega como otro adaptador de este mismo puerto.
 */
@Injectable()
export class PdfTextAdapter implements DocumentTextPort {
  private readonly logger = new Logger('PdfTextAdapter');
  /** Ajustable en pruebas. */
  protected timeoutMs = PARSE_TIMEOUT_MS;
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  async extractText(data: Buffer, contentType?: string): Promise<string | null> {
    const looksPdf = data.subarray(0, 5).toString('latin1') === '%PDF-';
    if (!looksPdf || (contentType && !/pdf|octet-stream/i.test(contentType))) return null;
    await this.acquire();
    try {
      const result = await this.parseIsolated(data);
      if (!result.ok) {
        // Nunca se registra el contenido del documento, solo que no se pudo leer.
        this.logger.warn(`No se pudo leer el PDF: ${result.name}`);
        return null;
      }
      const text = result.text.trim();
      return text.length >= MIN_TEXT_LENGTH ? text : null;
    } finally {
      this.release();
    }
  }

  private parseIsolated(data: Buffer): Promise<WorkerResult> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result: WorkerResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        void worker.terminate().catch(() => undefined);
        resolve(result);
      };
      const worker = new Worker(WORKER_SOURCE, {
        eval: true,
        workerData: {
          data: new Uint8Array(data),
          maxPages: MAX_PAGES,
          modulePath: require.resolve('pdf-parse'),
        },
        resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
        stdout: true,
        stderr: true,
      });
      const timer = setTimeout(() => finish({ ok: false, name: 'Timeout' }), this.timeoutMs);
      worker.once('message', (message: WorkerResult) => finish(message));
      worker.once('error', (error) => finish({ ok: false, name: error.name || 'Error' }));
      worker.once('exit', () => finish({ ok: false, name: 'WorkerExit' }));
    });
  }

  private async acquire(): Promise<void> {
    if (this.running < MAX_CONCURRENT_PARSES) {
      this.running += 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.running -= 1;
  }
}
