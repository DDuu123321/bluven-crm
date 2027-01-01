// Stored pictures: measured, and prepared for a program to read or for a page to show.
import sharp from 'sharp';
import { THUMBNAIL_TYPES, getStorage } from './storage';

/** Longest side, in pixels. Enough to read the print on a photographed bill. */
const READING_SIZE = 2_000;

/**
 * A stored picture turned upright, scaled down to at most 2000 pixels on its longer side and
 * re-encoded as JPEG. Null when the file cannot be decoded as a picture.
 */
export async function imageForReading(storageKey: string): Promise<Buffer | null> {
  try {
    return await sharp(getStorage().absolutePath(storageKey), { failOn: 'none' })
      .rotate()
      .resize(READING_SIZE, READING_SIZE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 85 })
      .toBuffer();
  } catch {
    return null;
  }
}

/** How large a picture is, in pixels. Null for a file that is not a picture of a kind the pages show. */
export async function imageSize(path: string, mimeType: string): Promise<{ width: number; height: number } | null> {
  if (!THUMBNAIL_TYPES.has(mimeType)) return null;
  try {
    const { width, height } = await sharp(path, { failOn: 'none' }).metadata();
    return width && height ? { width, height } : null;
  } catch {
    return null;
  }
}

/**
 * A stored picture as a page shows it: upright, at most `longest` pixels on its longer side, as
 * WebP. Null for a file that is not a picture of a kind the pages show, or cannot be decoded.
 */
export async function imageForShowing(storageKey: string, mimeType: string, longest: number): Promise<Buffer | null> {
  if (!THUMBNAIL_TYPES.has(mimeType)) return null;
  try {
    return await sharp(getStorage().absolutePath(storageKey), { failOn: 'none' }).rotate().resize(longest, longest, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
  } catch {
    return null;
  }
}
