/**
 * Limpia los metadatos de una foto de "Perdidos y encontrados" ANTES de
 * guardarla. Una foto tomada con el celular lleva en su EXIF las coordenadas
 * GPS exactas de donde se tomó (casi siempre la casa de la familia) y datos
 * del aparato. Publicarla tal cual expone la dirección de una persona.
 *
 * Sin dependencias nativas: recorre la estructura del archivo y descarta los
 * bloques de metadatos, sin decodificar la imagen.
 *   - JPEG: quita APP1 (EXIF/XMP), APP3–APP13, APP15 y comentarios (COM).
 *     Conserva APP0 (JFIF), APP2 (perfil de color ICC) y APP14 (Adobe), que
 *     no tienen datos personales y cambian cómo se ven los colores.
 *   - PNG: conserva solo los bloques de imagen y color; quita eXIf, tEXt,
 *     zTXt, iTXt, tIME y cualquier otro auxiliar.
 * También comprueba que el contenido sea de verdad JPEG o PNG (no basta el
 * tipo que declara el navegador) y rechaza dimensiones absurdas (bombas de
 * descompresión que congelan el navegador de quien abre la página).
 */

export class InvalidImageError extends Error {}

export interface SanitizedImage {
  data: Buffer;
  contentType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
}

/** Lado máximo aceptado y total de píxeles (40 MP). */
export const MAX_IMAGE_SIDE = 8000;
export const MAX_IMAGE_PIXELS = 40_000_000;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Bloques PNG que se conservan (imagen y color; nada de texto ni fechas). */
const PNG_KEEP = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'iCCP',
  'sBIT',
  'bKGD',
  'pHYs',
]);

/** Marcadores JPEG de segmentos de aplicación que se conservan. */
const JPEG_KEEP_APP = new Set([0xe0, 0xe2, 0xee]);

function assertDimensions(width: number, height: number): void {
  if (width < 1 || height < 1) {
    throw new InvalidImageError('La imagen no tiene dimensiones válidas.');
  }
  if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) {
    throw new InvalidImageError('La imagen es demasiado grande.');
  }
}

function isStartOfFrame(marker: number): boolean {
  // SOF0–SOF15 salvo DHT (C4), JPG (C8) y DAC (CC).
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

function sanitizeJpeg(input: Buffer): SanitizedImage {
  const parts: Buffer[] = [input.subarray(0, 2)];
  let offset = 2;
  let width = 0;
  let height = 0;

  while (offset < input.length) {
    if (input[offset] !== 0xff) {
      throw new InvalidImageError('JPEG mal formado.');
    }
    // Bytes de relleno 0xFF antes del marcador.
    let markerOffset = offset;
    while (markerOffset < input.length && input[markerOffset] === 0xff) markerOffset += 1;
    if (markerOffset >= input.length) throw new InvalidImageError('JPEG incompleto.');
    const marker = input[markerOffset];
    const segmentStart = markerOffset - 1;

    // Marcadores sin longitud: TEM y RSTn. EOI termina la imagen.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(input.subarray(segmentStart, markerOffset + 1));
      offset = markerOffset + 1;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(input.subarray(segmentStart, markerOffset + 1));
      offset = input.length;
      break;
    }
    if (markerOffset + 2 >= input.length) throw new InvalidImageError('JPEG incompleto.');
    const length = input.readUInt16BE(markerOffset + 1);
    if (length < 2) throw new InvalidImageError('JPEG mal formado.');
    const segmentEnd = markerOffset + 1 + length;
    if (segmentEnd > input.length) throw new InvalidImageError('JPEG incompleto.');

    if (isStartOfFrame(marker)) {
      if (length < 7) throw new InvalidImageError('JPEG mal formado.');
      height = input.readUInt16BE(markerOffset + 4);
      width = input.readUInt16BE(markerOffset + 6);
    }

    if (marker === 0xda) {
      // Inicio de los datos comprimidos: desde aquí hasta el final va tal cual.
      parts.push(input.subarray(segmentStart));
      offset = input.length;
      break;
    }

    const isApp = marker >= 0xe0 && marker <= 0xef;
    const drop = (isApp && !JPEG_KEEP_APP.has(marker)) || marker === 0xfe;
    if (!drop) parts.push(input.subarray(segmentStart, segmentEnd));
    offset = segmentEnd;
  }

  assertDimensions(width, height);
  return { data: Buffer.concat(parts), contentType: 'image/jpeg', width, height };
}

function sanitizePng(input: Buffer): SanitizedImage {
  const parts: Buffer[] = [PNG_SIGNATURE];
  let offset = PNG_SIGNATURE.length;
  let width = 0;
  let height = 0;
  let sawEnd = false;

  while (offset + 12 <= input.length) {
    const length = input.readUInt32BE(offset);
    const type = input.toString('latin1', offset + 4, offset + 8);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > input.length) throw new InvalidImageError('PNG incompleto.');
    if (type === 'IHDR') {
      if (length < 8) throw new InvalidImageError('PNG mal formado.');
      width = input.readUInt32BE(offset + 8);
      height = input.readUInt32BE(offset + 12);
    }
    if (PNG_KEEP.has(type)) parts.push(input.subarray(offset, chunkEnd));
    offset = chunkEnd;
    if (type === 'IEND') {
      sawEnd = true;
      break;
    }
  }
  if (!sawEnd) throw new InvalidImageError('PNG incompleto.');

  assertDimensions(width, height);
  return { data: Buffer.concat(parts), contentType: 'image/png', width, height };
}

/** Valida por contenido (no por el tipo declarado) y quita los metadatos. */
export function sanitizeImage(input: Buffer): SanitizedImage {
  if (input.length > 4 && input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff) {
    return sanitizeJpeg(input);
  }
  if (input.length > PNG_SIGNATURE.length && input.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return sanitizePng(input);
  }
  throw new InvalidImageError('Sube una foto JPG o PNG.');
}
