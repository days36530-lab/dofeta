import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProductPresentation } from '../src/security/productPresentation.js';

const jpeg = bytes => `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`;
const image = (name = 'cover.jpg', bytes = [0xff, 0xd8, 0xff, 0x00]) => ({
  name, mimeType: 'image/jpeg', dataUrl: jpeg(bytes), caption: 'Обложка',
});

test('product presentation accepts safe independent media and HTTPS contacts', () => {
  const result = validateProductPresentation({
    productMedia: [image()],
    contactLinks: [{ label: 'Telegram', url: 'https://t.me/example' }],
  });
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.productMedia.map(({ name, mimeType, caption }) => ({ name, mimeType, caption })), [
    { name: 'cover.jpg', mimeType: 'image/jpeg', caption: 'Обложка' },
  ]);
  assert.deepEqual(result.contactLinks, [{ label: 'Telegram', url: 'https://t.me/example' }]);
});

test('product presentation accepts video with a matching container signature', () => {
  const bytes = Buffer.from([0, 0, 0, 0, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  const result = validateProductPresentation({
    productMedia: [{ name: 'clip.mp4', mimeType: 'video/mp4', dataUrl: `data:video/mp4;base64,${bytes.toString('base64')}` }],
  });
  assert.equal(result.valid, true);
  assert.equal(result.productMedia[0].mimeType, 'video/mp4');
});

test('product presentation rejects unsafe filenames, duplicate names, mismatched data and unsafe links', () => {
  const result = validateProductPresentation({
    productMedia: [
      image('../cover.jpg'),
      image('cover.jpg'),
      image('Cover.JPG'),
      { ...image('fake.jpg'), mimeType: 'image/png' },
    ],
    contactLinks: [{ label: 'Unsafe', url: 'javascript:alert(1)' }],
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes('INVALID_PRODUCT_MEDIA_NAME'));
  assert.ok(result.errors.includes('DUPLICATE_PRODUCT_MEDIA'));
  assert.ok(result.errors.includes('INVALID_PRODUCT_MEDIA_TYPE'));
  assert.ok(result.errors.includes('INVALID_PRODUCT_CONTACT_LINK'));
});

test('product presentation enforces media count and byte limits', () => {
  const tooMany = validateProductPresentation({ productMedia: Array.from({ length: 13 }, (_, index) => image(`cover-${index}.jpg`)) });
  assert.ok(tooMany.errors.includes('INVALID_PRODUCT_MEDIA'));

  const tooLarge = validateProductPresentation({ productMedia: [image('large.jpg', [0xff, 0xd8, 0xff, 0x00])] }, {
    maxFileBytes: 3,
    maxTotalBytes: 3,
  });
  assert.ok(tooLarge.errors.includes('PRODUCT_MEDIA_FILE_TOO_LARGE'));

  const totalTooLarge = validateProductPresentation({
    productMedia: [image('one.jpg'), image('two.jpg')],
  }, { maxFileBytes: 8, maxTotalBytes: 7 });
  assert.ok(totalTooLarge.errors.includes('PRODUCT_MEDIA_TOTAL_TOO_LARGE'));
});

test('product presentation never accepts unsupported or malformed media', () => {
  assert.ok(validateProductPresentation({ productMedia: [image('archive.svg')] }).errors.includes('INVALID_PRODUCT_MEDIA_TYPE'));
  assert.ok(validateProductPresentation({
    productMedia: [{ ...image(), dataUrl: 'data:image/jpeg;base64,not+valid===' }],
  }).errors.includes('INVALID_PRODUCT_MEDIA_DATA'));
  assert.ok(validateProductPresentation({
    contactLinks: Array.from({ length: 11 }, (_, index) => ({ label: `Link ${index}`, url: 'https://example.test' })),
  }).errors.includes('INVALID_PRODUCT_CONTACT_LINKS'));
});
