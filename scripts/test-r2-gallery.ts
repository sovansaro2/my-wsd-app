import assert from 'node:assert/strict';
import { r2GalleryObjects } from '../server/r2Gallery';

const account = 'a'.repeat(32);
const objects = r2GalleryObjects({
  WSD_R2_ACCOUNT_ID: account,
  WSD_R2_ACCESS_KEY_ID: 'fixture-access-key',
  WSD_R2_SECRET_ACCESS_KEY: 'fixture-secret-key',
});
const key = 'album/' + 'b'.repeat(64) + '/thumb.webp';
const data = Buffer.from('synthetic image');
const original = globalThis.fetch;
let calls = 0;
let status = 200;
let contentType = 'image/webp';
globalThis.fetch = async (input, init) => {
  calls++;
  const request = new Request(input, init);
  assert.equal(request.url, 'https://' + account + '.r2.cloudflarestorage.com/wsd-gallery-dev/' + key);
  assert.equal(request.redirect, 'error');
  assert.match(request.headers.get('authorization') ?? '', /\/auto\/s3\/aws4_request/);
  if (request.method === 'PUT') {
    assert.equal(request.headers.get('if-none-match'), '*');
    assert.match(request.headers.get('authorization') ?? '', /SignedHeaders=[^,]*if-none-match/);
    assert.equal(request.headers.get('content-type'), 'image/webp');
    assert.deepEqual(Buffer.from(await request.arrayBuffer()), data);
    return new Response(null, { status });
  }
  return new Response(new Uint8Array(data), {
    status,
    headers: { 'content-type': contentType, 'content-length': String(data.length) },
  });
};
try {
  await assert.rejects(r2GalleryObjects({}).checkUpload(), /GALLERY_STORAGE_UNAVAILABLE/);
  await assert.rejects(objects.get('../wsd-library/anything'), /INVALID_IMAGE/);
  assert.equal(calls, 0);
  await objects.putIfAbsent(key, data);
  status = 412;
  await assert.rejects(objects.putIfAbsent(key, data), /GALLERY_STORAGE_UNAVAILABLE/);
  status = 200;
  assert.deepEqual(await objects.get(key), data);
  contentType = 'text/html';
  assert.equal(await objects.get(key), null);
  status = 404;
  assert.equal(await objects.get(key), null);
  console.log('Summary: 7 passed');
} finally {
  globalThis.fetch = original;
}
