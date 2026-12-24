// Evidence photo validation and redaction. Magic bytes decide the accepted
// formats (JPEG/PNG only); sharp decodes, enforces dimensions, strips metadata
// by re-encoding, and renders pixelated derivatives for reviewer bounding boxes.
// No network, no original ever leaves this module unmodified.

import { createHash } from 'node:crypto';
import sharp from 'sharp';

import { normalizeRedactionBoxes } from './incidents.js';

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MIN_PHOTO_SIDE = 64;
export const MAX_PHOTO_SIDE = 8192;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

function fail(code, message) {
  return { ok: false, code, message };
}

function ok(value) {
  return { ok: true, value };
}

export function detectImageFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return 'png';
  if (buffer.subarray(0, JPEG_SIGNATURE.length).equals(JPEG_SIGNATURE)) return 'jpeg';
  return null;
}

// Conservative polyglot check: an image must not also carry markup/document
// payloads in its header or trailer. Random binary is not scanned beyond these
// bounded windows to avoid false positives.
export function containsForeignPayload(buffer) {
  if (!Buffer.isBuffer(buffer)) return false;
  const head = buffer.subarray(0, Math.min(1024, buffer.length)).toString('latin1').toLowerCase();
  const tail = buffer
    .subarray(Math.max(0, buffer.length - 1024))
    .toString('latin1')
    .toLowerCase();
  const headerMarkers = ['<svg', '<!doctype html', '<html', '<script', '%pdf-'];
  if (headerMarkers.some((marker) => head.includes(marker))) return true;
  const trailerMarkers = ['%pdf-', 'pk\u0003\u0004'];
  return trailerMarkers.some((marker) => tail.includes(marker));
}

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Validate and sanitize one uploaded photo. Returns sanitized bytes (metadata
 * stripped), dimensions, format, and the content address of the stored bytes.
 */
export async function inspectAndSanitizePhoto(rawBuffer) {
  if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length === 0) {
    return fail('INVALID_PHOTO', 'Photo bytes are required');
  }
  if (rawBuffer.length > MAX_PHOTO_BYTES) {
    return fail('PHOTO_TOO_LARGE', `Photo exceeds the ${MAX_PHOTO_BYTES} byte limit`);
  }
  const format = detectImageFormat(rawBuffer);
  if (!format) {
    return fail('UNSUPPORTED_PHOTO_FORMAT', 'Only JPEG or PNG photos are accepted (magic-byte check)');
  }
  if (containsForeignPayload(rawBuffer)) {
    return fail('POLYGLOT_PHOTO', 'Photo contains an embedded foreign document payload');
  }

  let metadata;
  try {
    metadata = await sharp(rawBuffer, {
      failOn: 'error',
      limitInputPixels: MAX_PHOTO_SIDE * MAX_PHOTO_SIDE,
    }).metadata();
  } catch {
    return fail('MALFORMED_PHOTO', 'Photo could not be decoded as a valid image');
  }
  if (metadata.format !== format) {
    return fail('MALFORMED_PHOTO', 'Photo content does not match its magic-byte format');
  }
  if (!Number.isInteger(metadata.width) || !Number.isInteger(metadata.height)) {
    return fail('MALFORMED_PHOTO', 'Photo dimensions are unavailable');
  }
  if (metadata.width < MIN_PHOTO_SIDE || metadata.height < MIN_PHOTO_SIDE) {
    return fail('PHOTO_DIMENSIONS', `Photo sides must be at least ${MIN_PHOTO_SIDE}px`);
  }
  if (metadata.width > MAX_PHOTO_SIDE || metadata.height > MAX_PHOTO_SIDE) {
    return fail('PHOTO_DIMENSIONS', `Photo sides must be at most ${MAX_PHOTO_SIDE}px`);
  }
  if (Number.isInteger(metadata.pages) && metadata.pages > 1) {
    return fail('MALFORMED_PHOTO', 'Animated or multi-page images are not accepted');
  }

  let sanitized;
  try {
    // .rotate() bakes in EXIF orientation; re-encoding drops all metadata (EXIF/GPS).
    const pipeline = sharp(rawBuffer, { failOn: 'error' }).rotate();
    sanitized =
      format === 'jpeg'
        ? await pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer()
        : await pipeline.png({ compressionLevel: 9 }).toBuffer();
  } catch {
    return fail('MALFORMED_PHOTO', 'Photo could not be re-encoded');
  }

  const cleanMeta = await sharp(sanitized).metadata();
  if (cleanMeta.format !== format || cleanMeta.exif || cleanMeta.icc || cleanMeta.xmp) {
    return fail('SANITIZATION_FAILED', 'Photo metadata could not be stripped');
  }

  return ok({
    sanitized,
    format,
    ext: format === 'jpeg' ? 'jpg' : 'png',
    sha256: sha256Hex(sanitized),
    width: cleanMeta.width,
    height: cleanMeta.height,
    bytes: sanitized.length,
  });
}

/**
 * Render a pixelated redacted derivative for reviewer-supplied normalized
 * bounding boxes. Fails closed on empty/invalid boxes or undecodable input.
 */
export async function renderRedactedDerivative({ sourceBuffer, boxes }) {
  const normalized = normalizeRedactionBoxes(boxes);
  if (!normalized) {
    return fail('INVALID_REDACTION', 'Redaction boxes must be normalized 0..1 rectangles');
  }
  if (!Buffer.isBuffer(sourceBuffer) || sourceBuffer.length === 0) {
    return fail('INVALID_PHOTO', 'Source photo bytes are required');
  }

  let width;
  let height;
  try {
    const metadata = await sharp(sourceBuffer, { failOn: 'error' }).metadata();
    width = metadata.width;
    height = metadata.height;
  } catch {
    return fail('MALFORMED_PHOTO', 'Source photo could not be decoded');
  }
  if (!Number.isInteger(width) || !Number.isInteger(height)) {
    return fail('MALFORMED_PHOTO', 'Source photo dimensions are unavailable');
  }

  const composites = [];
  for (const box of normalized) {
    const left = Math.max(0, Math.floor(box.x * width));
    const top = Math.max(0, Math.floor(box.y * height));
    const regionWidth = Math.max(1, Math.min(width - left, Math.ceil(box.width * width)));
    const regionHeight = Math.max(1, Math.min(height - top, Math.ceil(box.height * height)));
    const region = await sharp(sourceBuffer)
      .extract({ left, top, width: regionWidth, height: regionHeight })
      .resize(Math.max(1, Math.ceil(regionWidth / 14)), Math.max(1, Math.ceil(regionHeight / 14)), {
        kernel: 'nearest',
      })
      .resize(regionWidth, regionHeight, { kernel: 'nearest' })
      .png()
      .toBuffer();
    composites.push({ input: region, left, top });
  }

  try {
    const buffer = await sharp(sourceBuffer).composite(composites).png().toBuffer();
    return ok({
      buffer,
      ext: 'png',
      format: 'png',
      sha256: sha256Hex(buffer),
      width,
      height,
    });
  } catch {
    return fail('REDACTION_FAILED', 'Redacted derivative could not be rendered');
  }
}
