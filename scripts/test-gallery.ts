import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { serveGallery } from './gallery-test-server';
import { galleryLimit } from '../shared/gallery';

const path = join(mkdtempSync(join(tmpdir(), 'wsd-gallery-')), 'fixture.sqlite');
let srv = await serveGallery(path);
let passed = 0;
function check(label: string, ok: boolean) {
  assert.ok(ok, label);
  passed++;
}
const req = (url: string, id = '', method = 'GET', body?: any, type = 'application/json') =>
  fetch(srv.url + '/api/gallery/' + url, {
    method,
    headers: { 'content-type': type, ...(id ? { Authorization: 'Bearer ' + id } : {}) },
    body,
  });
const library = async (id = '') => (await req('library', id)).json() as Promise<any>;
const img = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: 'teal' } })
  .png()
  .toBuffer();
const upload = (user = 'admin', bytes = img, mime = 'image/png') =>
  req('stage/sample', user, 'POST', bytes, mime);
try {
  const list = await library();
  check(
    'published only',
    list.albums.length === 5 && !list.manage && list.albums.every((a: any) => a.status === 'published'),
  );
  check('admin seed draft', (await library('admin')).albums.length === 6);
  check('anonymous upload', (await upload('')).status === 401);
  check('member upload', (await upload('member')).status === 403);
  check('unverified admin upload', (await upload('unverified')).status === 403);
  check('wrong MIME', (await upload('admin', img, 'image/jpeg')).status === 415);
  check('bad bytes', (await upload('admin', Buffer.from('invalid'))).status === 415);
  check('SVG rejected', (await upload('admin', Buffer.from('<svg/>'), 'image/svg+xml')).status === 415);
  check('over limit', (await upload('admin', Buffer.alloc(galleryLimit + 1))).status === 413);
  const staged = await upload();
  check('no cache', staged.ok && staged.headers.get('cache-control')?.includes('no-store') === true);
  const photo: any = await staged.json();
  const read = (id: string, thumb = false) => req('media/sample/' + photo.id + (thumb ? '/thumb' : ''), id);
  check('not published', (await read('')).status === 404);
  check(
    'other admin cannot see staging',
    (await read('second')).status === 404 && !(await library('second')).pending.length,
  );
  const info = async (small: boolean) =>
    sharp(Buffer.from(await (await read('admin', small)).arrayBuffer())).metadata();
  check('bounded image', (await info(false)).width === 2560);
  const meta = await info(true);
  check('thumbnail size and type', meta.width === 560 && meta.format === 'webp' && !meta.exif);
  await srv.close();
  srv = await serveGallery(path);
  check('restart preserves interrupted staging', (await library('admin')).pending[0].photo.id === photo.id);
  await upload();
  check('retry idempotent', (await library('admin')).pending.length === 1);
  const album = {
    id: 'sample',
    titleKm: 'ពិធីបុណ្យ',
    titleEn: 'Test',
    eventDate: '2026-12-16',
    descriptionKm: '',
    descriptionEn: '',
    status: 'draft',
    version: 0,
    photos: [photo],
    coverPhotoId: photo.id,
  };
  const save = (patch: any = {}, user = 'admin') =>
    req('albums', user, 'PUT', JSON.stringify({ ...album, ...patch }));
  check('member cannot save', (await save({}, 'member')).status === 403);
  check('foreign staging cannot be linked', (await save({}, 'second')).status === 404);
  check('duplicate id blocked', (await save({ photos: [photo, photo] })).status === 409);
  check(
    'arbitrary reference blocked',
    (await save({ photos: [photo, { ...photo, id: 'unknown' }] })).status === 404,
  );
  check('rollback preserves upload', (await library('admin')).pending.length === 1);
  check('reject nonexistent date', (await save({ eventDate: '2026-02-30' })).status === 400);
  check('cover must be in collection', (await save({ coverPhotoId: 'unknown' })).status === 400);
  check('draft saved', (await save()).ok && !(await library('admin')).pending.length);
  check('lost receipt retry', ((await (await save()).json()) as any).version === 1);
  check('draft image denied', (await read('member')).status === 404);
  check('stale edit blocked', (await save({ status: 'published' })).status === 409);
  check('publish', (await save({ status: 'published', version: 1 })).ok);
  await srv.close();
  srv = await serveGallery(path);
  check(
    'published survives provider restart',
    (await library()).albums.some((a: any) => a.id === 'sample') && (await read('')).ok,
  );
  const other = await sharp(img).jpeg().toBuffer();
  const second: any = await (await upload('admin', other, 'image/jpeg')).json();
  check('new photo pending', (await library('admin')).pending.length === 1);
  check(
    'unpublish and remove',
    (await save({ version: 2, photos: [], coverPhotoId: '' })).ok && (await read('admin')).status === 404,
  );
  check('concurrent staged upload retained', (await library('admin')).pending[0]?.photo.id === second.id);
  check(
    'explicit discard withdraws staging',
    (await save({ version: 3, photos: [], coverPhotoId: '', discarded: [second.id] })).ok &&
      !(await library('admin')).pending.length,
  );
  await upload();
  check('reattach and publish', (await save({ version: 4, status: 'published' })).ok && (await read('')).ok);
  const archive = (user: string, v = 5) => req('albums/sample?version=' + v, user, 'DELETE');
  check('member cannot archive', (await archive('member')).status === 403);
  check('stale archive', (await archive('admin', 1)).status === 409);
  check('archive withdraws media', (await archive('admin')).ok && (await read('')).status === 404);
  console.log('Summary: ' + passed + ' passed');
} finally {
  await srv.close();
}
