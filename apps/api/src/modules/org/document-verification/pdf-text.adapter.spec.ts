import { deflateSync } from 'node:zlib';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { PdfTextAdapter } from './pdf-text.adapter';

async function pdfWith(lines: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  lines.forEach((line, i) => page.drawText(line, { x: 40, y: 760 - i * 18, size: 11, font }));
  return Buffer.from(await doc.save());
}

describe('PdfTextAdapter', () => {
  const adapter = new PdfTextAdapter();

  it('devuelve null para algo que no es PDF o está dañado', async () => {
    expect(await adapter.extractText(Buffer.from('\x89PNG....'), 'image/png')).toBeNull();
    expect(await adapter.extractText(Buffer.from('%PDF-1.7 basura'), 'application/pdf')).toBeNull();
  });

  // La lectura corre en un hilo aparte (Node real), así que pdf.js funciona
  // también bajo Jest.
  it('lee la capa de texto de un PDF generado', async () => {
    const pdf = await pdfWith(['Formulario del Registro Unico Tributario', 'NIT 900123456-8']);
    const out = await adapter.extractText(pdf, 'application/pdf');
    expect(out).toContain('Registro Unico Tributario');
    expect(out).toContain('900123456-8');
  });

  it('auditoría run-final M8: un flujo FlateDecode que se infla sin límite se corta a tiempo', async () => {
    const bounded = new PdfTextAdapter();
    (bounded as unknown as { timeoutMs: number }).timeoutMs = 1_500;
    // ~0,25 MB subidos que se inflan a 256 MB de contenido de página.
    const pdf = flateBombPdf(256 * 1024 * 1024);
    expect(pdf.length).toBeLessThan(400 * 1024);
    const started = Date.now();
    expect(await bounded.extractText(pdf, 'application/pdf')).toBeNull();
    expect(Date.now() - started).toBeLessThan(5_000);
    // Y después sigue leyendo documentos normales.
    const ok = await pdfWith(['Camara de Comercio de Bogota', 'Certificado de existencia']);
    expect(await bounded.extractText(ok, 'application/pdf')).toContain('Camara de Comercio');
  });
});

/** Un PDF válido de una página cuyo contenido es un FlateDecode de espacios. */
function flateBombPdf(decodedBytes: number): Buffer {
  const stream = deflateSync(Buffer.alloc(decodedBytes, 0x20), { level: 9 });
  const objects: Buffer[] = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>'),
    Buffer.concat([
      Buffer.from(`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`),
      stream,
      Buffer.from('\nendstream'),
    ]),
  ];
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')];
  const offsets: number[] = [];
  let at = parts[0].length;
  objects.forEach((body, i) => {
    offsets.push(at);
    const obj = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
    parts.push(obj);
    at += obj.length;
  });
  const xref =
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`;
  parts.push(Buffer.from(xref));
  return Buffer.concat(parts);
}
