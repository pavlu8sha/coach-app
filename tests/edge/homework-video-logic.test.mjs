import test from 'node:test';
import assert from 'node:assert/strict';
import { completeVideo, looksLikeVideo, rpcFailure, safePath, same, totalSize } from '../../supabase/functions/homework-video/video-logic.js';

const A = '00000000-0000-0000-0000-0000000000ca', B = '11111111-1111-1111-1111-111111111111';
const box = (type, brand = 'isom') => new Uint8Array([0, 0, 0, 24, ...Buffer.from(type + brand), 0, 0, 0, 0]);

test('видео узнается по содержимому, а не по имени', () => {
  for (const b of [box('ftyp'), box('ftyp', 'qt  '), box('ftyp', '3gp4'), box('moov'), box('wide')]) assert.equal(looksLikeVideo(b), true);
  assert.equal(looksLikeVideo(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0])), true);
  for (const b of [new Uint8Array(), box('ftyp', 'heic'), new Uint8Array(Buffer.from('<html><script>')), new Uint8Array(Buffer.from('\x89PNG\r\n\x1a\n0000')), 'ftyp']) assert.equal(looksLikeVideo(b), false);
});

const part = (type, n = 8, big = false) => {
  const b = Buffer.alloc(big ? n + 8 : n);
  if (big) { b.writeUInt32BE(1, 0); b.writeBigUInt64BE(BigInt(b.length), 8); } else b.writeUInt32BE(n, 0);
  b.write(type, 4, 'latin1');
  return b;
};
const ftyp = (brand = 'isom') => { const b = part('ftyp', 24); b.write(brand, 8, 'latin1'); return b; };
const complete = (buf, ext = 'mp4') => completeVideo(new Uint8Array(buf.subarray(0, 64)), buf.length, ext, async (at) => new Uint8Array(buf.subarray(at, at + 16)));

test('целый файл: описание и кадры в любом порядке, длинные размеры, хвост телефона', async () => {
  assert.equal(await complete(Buffer.concat([ftyp(), part('moov', 300), part('mdat', 5000)])), true);
  assert.equal(await complete(Buffer.concat([ftyp('qt  '), part('wide'), part('mdat', 5000, true), part('moov', 300)]), 'mov'), true);
  assert.equal(await complete(Buffer.concat([ftyp(), part('moov', 300), part('mdat', 500), Buffer.from('trailer')])), true);
  const open = part('mdat', 900); open.writeUInt32BE(0, 0);
  assert.equal(await complete(Buffer.concat([ftyp(), part('moov', 300), open])), true);
});

test('оборванный, пустой и подмененный файл не принимается', async () => {
  const whole = Buffer.concat([ftyp(), part('mdat', 5000), part('moov', 300)]);
  for (const cut of [5324 - 1, 5024, 3000, 24]) assert.equal(await complete(whole.subarray(0, cut)), false, String(cut));
  assert.equal(await complete(Buffer.concat([ftyp(), part('moov', 300)])), false);
  assert.equal(await complete(Buffer.concat([ftyp(), Buffer.alloc(500)])), false);
  assert.equal(await complete(Buffer.concat([ftyp('M4A '), part('moov', 300), part('mdat', 500)])), false);
  let reads = 0;
  const many = Buffer.concat([ftyp(), ...Array.from({ length: 500 }, () => part('free'))]);
  assert.equal(await completeVideo(new Uint8Array(many.subarray(0, 64)), many.length, 'mp4', async (at) => { reads++; return new Uint8Array(many.subarray(at, at + 16)); }), false);
  assert.ok(reads <= 64);
});

test('расширение и содержимое совпадают', async () => {
  const webm = Buffer.alloc(200); webm.set([0x1a, 0x45, 0xdf, 0xa3]); webm.write('webm', 24, 'latin1');
  const mkv = Buffer.alloc(200); mkv.set([0x1a, 0x45, 0xdf, 0xa3]); mkv.write('matroska', 24, 'latin1');
  assert.equal(await complete(webm, 'webm'), true);
  assert.equal(await complete(mkv, 'webm'), false);
  assert.equal(await complete(webm, 'mp4'), false);
  assert.equal(await complete(Buffer.concat([ftyp(), part('moov', 300), part('mdat', 500)]), 'webm'), false);
});

test('путь только своего вида', () => {
  assert.equal(safePath(`${A}/${B}.mp4`), true);
  for (const p of [null, '', `${A}/${B}.pdf`, `../${B}.mp4`, `${A}/../${B}.mp4`, `${A}/${B}.mp4/x`, `/${A}/${B}.mov`]) assert.equal(safePath(p), false);
});

test('размер из Content-Range, без него из Content-Length', () => {
  assert.equal(totalSize(206, 'bytes 0-31/12345', '32'), 12345);
  assert.equal(totalSize(206, 'bytes 0-31/*', '32'), null);
  assert.equal(totalSize(200, null, '777'), 777);
  assert.equal(totalSize(200, null, null), null);
});

test('тексты базы наружу только из списка', () => {
  assert.deepEqual(rpcFailure({ code: '22023', message: 'consent required' }), { status: 400, error: 'consent required' });
  for (const m of ['subscription ended', 'video limit reached']) assert.deepEqual(rpcFailure({ code: '22023', message: m }), { status: 400, error: m });
  assert.deepEqual(rpcFailure({ code: '22023', message: 'storage full' }), { status: 400, error: 'storage full' });
  assert.deepEqual(rpcFailure({ code: '22023', message: 'секрет' }), { status: 400, error: 'bad_request' });
  assert.deepEqual(rpcFailure({ code: '42501', message: 'x' }), { status: 403, error: 'forbidden' });
  assert.deepEqual(rpcFailure({ code: 'XX000', message: 'relation x' }), { status: 500, error: 'internal' });
});

test('сравнение секрета', () => {
  assert.equal(same('abc', 'abc'), true);
  assert.equal(same('abc', 'abd'), false);
  assert.equal(same('', 'a'), false);
});
