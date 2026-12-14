/**
 * Prepara una foto antes de subirla: la redibuja en un lienzo y la exporta
 * como JPEG de máximo 1600 px. Así pesa poco (en diciembre muchos suben fotos
 * desde datos móviles) y sale SIN metadatos: el lienzo no copia el EXIF, que
 * guarda el GPS de donde se tomó. El servidor vuelve a limpiarla de todos modos.
 *
 * Si el navegador no puede (formato raro, memoria), devuelve el archivo tal cual
 * y el servidor decide: acepta JPG/PNG y rechaza lo demás.
 */

export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif';
/** Límite antes de reducir (una foto de celular moderna pesa 3–8 MB). */
export const PHOTO_MAX_INPUT_MB = 20;

export function scaledSize(width: number, height: number, maxSide = PHOTO_MAX_SIDE) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export async function preparePhoto(file: File): Promise<File> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
  try {
    // `from-image` respeta la orientación del celular antes de descartar el EXIF.
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { width, height } = scaledSize(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85),
    );
    if (!blob) return file;
    return new File([blob], 'foto.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
}
