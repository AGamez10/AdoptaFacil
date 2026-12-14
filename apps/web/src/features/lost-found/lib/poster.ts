import QRCode from 'qrcode';
import { LostFoundKind, type LostFoundReportPublic } from '@adoptafacil/contracts';
import { KIND_POSTER_TITLE, reportTitle, whereAndWhen } from '../model/lost-found-view';

/**
 * Cartel para compartir (1080×1350, el formato de estados de WhatsApp e
 * Instagram): título grande, foto, señas, zona y un código QR al aviso. No
 * lleva el teléfono: quien quiera ayudar entra al aviso, y el contacto exige
 * cuenta (así frenamos a quienes cazan teléfonos para extorsionar).
 *
 * Se dibuja en el navegador, sin servidor. Si la foto no se puede cargar, el
 * cartel sale igual sin ella.
 */

export const POSTER_WIDTH = 1080;
export const POSTER_HEIGHT = 1350;

const COLORS = {
  lost: '#E8603C', // coral oscuro: urgencia, con contraste AA para el texto blanco
  found: '#178F84', // teal de la marca, oscurecido para contraste AA
  navy: '#1F2D3D',
  muted: '#4A5868',
  paper: '#FFFFFF',
  band: '#F4F6F8',
};

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Parte un texto en líneas que caben en `maxWidth`, con "…" si sobra. */
export function wrapLines(
  measure: (text: string) => number,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate) <= maxWidth || !current) {
      current = candidate;
      continue;
    }
    lines.push(current);
    current = word;
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && current) lines.push(current);
  const consumed = lines.join(' ').split(' ').length;
  if (consumed < words.length && lines.length > 0) {
    let last = lines[lines.length - 1];
    while (last.length > 1 && measure(`${last}…`) > maxWidth) last = last.slice(0, -1);
    lines[lines.length - 1] = `${last.trimEnd()}…`;
  }
  return lines;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    // Sin esto el lienzo queda "contaminado" y no se puede exportar el PNG.
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

/** Dibuja la foto recortada para llenar el recuadro (como `object-fit: cover`). */
function drawCover(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (image.naturalWidth - sw) / 2;
  const sy = (image.naturalHeight - sh) / 2;
  ctx.drawImage(image, sx, sy, sw, sh, x, y, w, h);
}

export async function drawPoster(
  canvas: HTMLCanvasElement,
  report: LostFoundReportPublic,
  url: string,
): Promise<void> {
  canvas.width = POSTER_WIDTH;
  canvas.height = POSTER_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  const accent = report.kind === LostFoundKind.Lost ? COLORS.lost : COLORS.found;
  const pad = 60;
  const inner = POSTER_WIDTH - pad * 2;

  ctx.fillStyle = COLORS.paper;
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

  // Franja superior con el título.
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, POSTER_WIDTH, 170);
  ctx.fillStyle = COLORS.paper;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.font = `900 104px ${FONT}`;
  ctx.fillText(KIND_POSTER_TITLE[report.kind], POSTER_WIDTH / 2, 92);

  // Foto (o un recuadro con la especie si no hay o no carga).
  const photoTop = 200;
  const photoHeight = 560;
  const photo = report.photos[0] ? await loadImage(report.photos[0].url) : null;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(pad, photoTop, inner, photoHeight, 28);
  ctx.clip();
  if (photo) {
    drawCover(ctx, photo, pad, photoTop, inner, photoHeight);
  } else {
    ctx.fillStyle = COLORS.band;
    ctx.fillRect(pad, photoTop, inner, photoHeight);
    ctx.fillStyle = COLORS.muted;
    ctx.font = `700 56px ${FONT}`;
    ctx.fillText('Sin foto', POSTER_WIDTH / 2, photoTop + photoHeight / 2);
  }
  ctx.restore();

  // Textos.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  let y = photoTop + photoHeight + 84;
  ctx.fillStyle = COLORS.navy;
  ctx.font = `800 60px ${FONT}`;
  for (const line of wrapLines((t) => ctx.measureText(t).width, reportTitle(report), inner, 1)) {
    ctx.fillText(line, pad, y);
    y += 70;
  }
  ctx.fillStyle = accent;
  ctx.font = `700 38px ${FONT}`;
  for (const line of wrapLines((t) => ctx.measureText(t).width, whereAndWhen(report), inner, 2)) {
    ctx.fillText(line, pad, y);
    y += 50;
  }
  ctx.fillStyle = COLORS.muted;
  ctx.font = `400 34px ${FONT}`;
  y += 6;
  for (const line of wrapLines((t) => ctx.measureText(t).width, report.description, inner, 3)) {
    ctx.fillText(line, pad, y);
    y += 46;
  }

  // Pie: QR al aviso + cómo ayudar + aviso anti-estafa.
  const footerTop = POSTER_HEIGHT - 230;
  ctx.fillStyle = COLORS.band;
  ctx.fillRect(0, footerTop, POSTER_WIDTH, 230);
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 180, errorCorrectionLevel: 'M' });
  const qrImage = await loadImage(qr);
  if (qrImage) ctx.drawImage(qrImage, pad, footerTop + 25, 180, 180);
  const textX = pad + 210;
  const textWidth = POSTER_WIDTH - textX - pad;
  ctx.fillStyle = COLORS.navy;
  ctx.font = `800 36px ${FONT}`;
  ctx.fillText(
    report.kind === LostFoundKind.Lost
      ? '¿Lo has visto? Escanea el código'
      : '¿Es tuyo? Escanea el código',
    textX,
    footerTop + 70,
    textWidth,
  );
  ctx.fillStyle = COLORS.muted;
  ctx.font = `400 28px ${FONT}`;
  ctx.fillText('Contacto seguro en AdoptaFácil', textX, footerTop + 115, textWidth);
  ctx.font = `700 26px ${FONT}`;
  ctx.fillText('Nunca pagues antes de ver al animal.', textX, footerTop + 160, textWidth);
}

/** Genera el cartel como PNG listo para descargar o compartir. */
export async function posterBlob(report: LostFoundReportPublic, url: string): Promise<Blob> {
  const canvas = document.createElement('canvas');
  await drawPoster(canvas, report, url);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('poster');
  return blob;
}
