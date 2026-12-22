import test from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeVideo, rpcFailure, safePath, same, totalSize } from '../../supabase/functions/homework-video/video-logic.js';

const A = '00000000-0000-0000-0000-0000000000ca', B = '11111111-1111-1111-1111-111111111111';
const box = (type, brand = 'isom') => new Uint8Array([0, 0, 0, 24, ...Buffer.from(type + brand), 0, 0, 0, 0]);

test('видео узнается по содержимому, а не по имени', () => {
  for (const b of [box('ftyp'), box('ftyp', 'qt  '), box('ftyp', '3gp4'), box('moov'), box('wide')]) assert.equal(looksLikeVideo(b), true);
  assert.equal(looksLikeVideo(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0])), true);
  for (const b of [new Uint8Array(), box('ftyp', 'heic'), new Uint8Array(Buffer.from('<html><script>')), new Uint8Array(Buffer.from('\x89PNG\r\n\x1a\n0000')), 'ftyp']) assert.equal(looksLikeVideo(b), false);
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
  assert.deepEqual(rpcFailure({ code: '22023', message: 'секрет' }), { status: 400, error: 'bad_request' });
  assert.deepEqual(rpcFailure({ code: '42501', message: 'x' }), { status: 403, error: 'forbidden' });
  assert.deepEqual(rpcFailure({ code: 'XX000', message: 'relation x' }), { status: 500, error: 'internal' });
});

test('сравнение секрета', () => {
  assert.equal(same('abc', 'abc'), true);
  assert.equal(same('abc', 'abd'), false);
  assert.equal(same('', 'a'), false);
});
