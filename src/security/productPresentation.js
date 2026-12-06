import { config } from '../../config/index.js';

const MIME_BY_EXTENSION = Object.freeze({
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  mp4: 'video/mp4',
  webm: 'video/webm',
});

const hasValidSignature = (bytes, mimeType) => {
  if (mimeType === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mimeType === 'image/gif') return bytes.subarray(0, 6).toString('ascii').match(/^GIF8[79]a$/) !== null;
  if (mimeType === 'image/webp') return bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  if (mimeType === 'video/mp4') return bytes.length >= 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp';
  if (mimeType === 'video/webm') return bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  return false;
};

const validHttpsUrl = value => {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
};

export function validateProductPresentation(input = {}, limits = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) input = {};
  if (!limits || typeof limits !== 'object' || Array.isArray(limits)) limits = {};
  const errors = [];
  const maxItems = limits.maxItems ?? 12;
  const maxFileBytes = limits.maxFileBytes ?? config.maxProjectFileBytes;
  const maxTotalBytes = limits.maxTotalBytes ?? config.maxProjectTotalBytes;
  const rawMedia = input.productMedia === undefined ? [] : input.productMedia;
  const productMedia = [];
  let totalBytes = 0;

  if (!Array.isArray(rawMedia) || rawMedia.length > maxItems) {
    errors.push('INVALID_PRODUCT_MEDIA');
  } else {
    const names = new Set();
    for (const item of rawMedia) {
      const name = item?.name;
      if (typeof name !== 'string' || !name || name.length > 200 || name.trim() !== name
        || /[\\/\0-\x1f\x7f]/.test(name) || name === '.' || name === '..') {
        errors.push('INVALID_PRODUCT_MEDIA_NAME');
        continue;
      }
      const key = name.toLocaleLowerCase('en-US');
      if (names.has(key)) {
        errors.push('DUPLICATE_PRODUCT_MEDIA');
        continue;
      }
      names.add(key);

      const extension = name.split('.').pop()?.toLowerCase();
      const expectedMime = MIME_BY_EXTENSION[extension];
      if (!expectedMime || item.mimeType !== expectedMime) {
        errors.push('INVALID_PRODUCT_MEDIA_TYPE');
        continue;
      }

      const dataUrl = item.dataUrl;
      const match = typeof dataUrl === 'string'
        ? dataUrl.match(/^data:([\w.+/-]+);base64,([A-Za-z0-9+/]+={0,2})$/)
        : null;
      if (!match || match[1] !== expectedMime) {
        errors.push('INVALID_PRODUCT_MEDIA_DATA');
        continue;
      }

      const encoded = match[2];
      const padding = encoded.match(/=*$/)?.[0].length || 0;
      const estimatedBytes = Math.floor(encoded.length * 3 / 4) - padding;
      if (estimatedBytes > maxFileBytes) {
        errors.push('PRODUCT_MEDIA_FILE_TOO_LARGE');
        continue;
      }
      const bytes = Buffer.from(encoded, 'base64');
      if (!bytes.length || bytes.toString('base64') !== encoded) {
        errors.push('INVALID_PRODUCT_MEDIA_DATA');
        continue;
      }
      if (bytes.length > maxFileBytes) {
        errors.push('PRODUCT_MEDIA_FILE_TOO_LARGE');
        continue;
      }
      if (!hasValidSignature(bytes, expectedMime)) {
        errors.push('INVALID_PRODUCT_MEDIA_SIGNATURE');
        continue;
      }

      totalBytes += bytes.length;
      const caption = item.caption === undefined ? '' : item.caption;
      if (typeof caption !== 'string' || caption.length > 300) {
        errors.push('INVALID_PRODUCT_MEDIA_CAPTION');
        continue;
      }
      productMedia.push({ name, mimeType: expectedMime, dataUrl, caption });
    }
  }
  if (totalBytes > maxTotalBytes) errors.push('PRODUCT_MEDIA_TOTAL_TOO_LARGE');

  const rawLinks = input.contactLinks === undefined ? [] : input.contactLinks;
  const contactLinks = [];
  if (!Array.isArray(rawLinks) || rawLinks.length > 10) {
    errors.push('INVALID_PRODUCT_CONTACT_LINKS');
  } else {
    for (const item of rawLinks) {
      const label = typeof item?.label === 'string' ? item.label.trim() : '';
      const url = typeof item?.url === 'string' ? item.url.trim() : '';
      if (!label || label.length > 60 || !validHttpsUrl(url)) {
        errors.push('INVALID_PRODUCT_CONTACT_LINK');
        continue;
      }
      contactLinks.push({ label, url });
    }
  }

  return { valid: errors.length === 0, errors, productMedia, contactLinks };
}
