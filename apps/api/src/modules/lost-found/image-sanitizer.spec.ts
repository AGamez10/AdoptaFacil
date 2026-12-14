import { InvalidImageError, sanitizeImage } from './image-sanitizer';
import { JPEG_WITH_GPS, PNG_WITH_TEXT } from './image-sanitizer.fixtures';

function pngWithSize(width: number, height: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(12 + 13);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'latin1');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  const iend = Buffer.alloc(12);
  iend.write('IEND', 4, 'latin1');
  return Buffer.concat([signature, ihdr, iend]);
}

describe('sanitizeImage (fotos de perdidos y encontrados)', () => {
  it('quita el EXIF (GPS, cámara) y los comentarios de una JPEG, y conserva la imagen', () => {
    expect(JPEG_WITH_GPS.includes('SecretPhoneMaker')).toBe(true);
    expect(JPEG_WITH_GPS.includes('Exif')).toBe(true);
    expect(JPEG_WITH_GPS.includes('casa de Ana')).toBe(true);

    const result = sanitizeImage(JPEG_WITH_GPS);

    expect(result.contentType).toBe('image/jpeg');
    expect({ width: result.width, height: result.height }).toEqual({ width: 16, height: 12 });
    expect(result.data.includes('SecretPhoneMaker')).toBe(false);
    expect(result.data.includes('Exif')).toBe(false);
    expect(result.data.includes('casa de Ana')).toBe(false);
    // Sigue siendo una JPEG completa: empieza en SOI y termina en EOI.
    expect([...result.data.subarray(0, 2)]).toEqual([0xff, 0xd8]);
    expect([...result.data.subarray(-2)]).toEqual([0xff, 0xd9]);
    expect(result.data.length).toBeLessThan(JPEG_WITH_GPS.length);
  });

  it('quita los textos de una PNG y conserva sus bloques de imagen', () => {
    expect(PNG_WITH_TEXT.includes('Calle 10')).toBe(true);
    const result = sanitizeImage(PNG_WITH_TEXT);
    expect(result.contentType).toBe('image/png');
    expect({ width: result.width, height: result.height }).toEqual({ width: 16, height: 12 });
    expect(result.data.includes('Calle 10')).toBe(false);
    expect(result.data.includes('tEXt')).toBe(false);
    expect(result.data.includes('IDAT')).toBe(true);
    expect(result.data.includes('IEND')).toBe(true);
  });

  it('decide por el contenido, no por el tipo declarado: rechaza lo que no es JPEG ni PNG', () => {
    expect(() => sanitizeImage(Buffer.from('GIF89a......'))).toThrow(InvalidImageError);
    expect(() => sanitizeImage(Buffer.from('<svg onload="x()"></svg>'))).toThrow(InvalidImageError);
    expect(() => sanitizeImage(Buffer.from('%PDF-1.7'))).toThrow(InvalidImageError);
  });

  it('rechaza archivos cortados o mal formados', () => {
    expect(() => sanitizeImage(JPEG_WITH_GPS.subarray(0, 40))).toThrow(InvalidImageError);
    expect(() => sanitizeImage(PNG_WITH_TEXT.subarray(0, PNG_WITH_TEXT.length - 12))).toThrow(
      InvalidImageError,
    );
  });

  it('rechaza dimensiones que congelarían el navegador (bomba de descompresión)', () => {
    expect(() => sanitizeImage(pngWithSize(50_000, 50_000))).toThrow(/demasiado grande/);
    expect(() => sanitizeImage(pngWithSize(7_000, 7_000))).toThrow(/demasiado grande/);
    expect(sanitizeImage(pngWithSize(1600, 1200)).width).toBe(1600);
    expect(() => sanitizeImage(pngWithSize(0, 10))).toThrow(InvalidImageError);
  });
});
