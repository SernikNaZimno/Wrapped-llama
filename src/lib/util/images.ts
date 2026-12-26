import type { Attachment } from '../types';

/** Modele i tak zmniejszają obrazy, a większe tylko wydłużają odpowiedź. */
const MAX_SIDE = 1568;
const MAX_BYTES = 3_000_000;
/** Te formaty Ollama czyta bez przeróbek. */
const NATIVE = ['image/png', 'image/jpeg'];

export function fit(width: number, height: number, limit: number) {
  const scale = Math.min(1, limit / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Przygotowuje obraz dla modelu: zmniejsza za duży i zamienia rzadsze formaty na JPEG. */
export async function readImage(file: Blob): Promise<Attachment> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Nie udało się odczytać tego obrazu.');
  }
  const size = fit(bitmap.width, bitmap.height, MAX_SIDE);
  const ready = NATIVE.includes(file.type) && file.size <= MAX_BYTES && size.width === bitmap.width;
  const blob = ready ? file : await redraw(bitmap, size);
  bitmap.close();
  return { mime: blob.type, data: await base64(blob) };
}

export const pictureUrl = ({ mime, data }: Attachment) => `data:${mime};base64,${data}`;

function redraw(bitmap: ImageBitmap, { width, height }: { width: number; height: number }): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d')!;
  // JPEG nie ma przezroczystości; bez tła wyszłaby czarna.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
}

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Nie udało się odczytać tego obrazu.'));
    reader.readAsDataURL(blob);
  });
}
