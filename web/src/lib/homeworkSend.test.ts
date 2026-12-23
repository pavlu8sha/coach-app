import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { cleanupVideos, homeworkError, sendVideo, type UploadProgress } from './homework';

// Условие В10 (docs/HOMEWORK_ACCEPTANCE.md): смена аккаунта и уход с экрана останавливают отправку на любой стадии.
const file = new File(['12345'], 'a.mp4', { type: 'video/mp4' });
let actions: string[] = [];
let reply: Record<string, () => Response>;
let onPut: () => void;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

class FakeXhr {
  upload: { onprogress?: unknown } = {}; status = 200;
  onload?: () => void; onabort?: () => void;
  open() {} abort() { this.onabort?.(); }
  send() { actions.push('put'); onPut(); queueMicrotask(() => this.onload?.()); }
}
const send = (state: UploadProgress = {}, ctl = new AbortController()) =>
  sendVideo({ player: 'p1', task: 't1', file, state, onProgress: () => {}, signal: ctl.signal });

beforeEach(() => {
  actions = [];
  onPut = () => {};
  reply = { begin: () => json({ id: 's1', url: 'https://x/up' }), finish: () => json({ status: 'pending' }), cleanup: () => json({ ok: true }) };
  fake.user = { id: 'u1' } as never;
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  vi.stubGlobal('fetch', vi.fn(async (_: string, o: { body: string }) => { const a = JSON.parse(o.body).action; actions.push(a); return reply[a](); }));
});
afterEach(() => vi.unstubAllGlobals());

describe('отправка видео: стадии', () => {
  it('обычный порядок', async () => {
    await send();
    expect(actions).toEqual(['begin', 'put', 'finish']);
  });
  it('другой аккаунт вошел во время загрузки: завершение от его имени не уходит', async () => {
    onPut = () => { fake.user = { id: 'u2' } as never; };
    const e = await send().catch(x => x);
    expect(homeworkError(e)).toMatch('другим аккаунтом');
    expect(actions).toEqual(['begin', 'put']);
  });
  it('повтор после сбоя связи не продолжает файл прежнего аккаунта', async () => {
    reply.finish = () => json({ error: 'storage' }, 502);
    const state: UploadProgress = {};
    await send(state).catch(() => {});
    expect(state.uploadedId).toBe('s1');
    fake.user = { id: 'u2' } as never;
    await send(state).catch(() => {});
    expect(actions).toEqual(['begin', 'put', 'finish', 'begin', 'put', 'finish']);
  });
  it('экран закрыт после загрузки: завершения нет', async () => {
    const ctl = new AbortController();
    onPut = () => queueMicrotask(() => queueMicrotask(() => ctl.abort()));
    await expect(send({}, ctl)).rejects.toThrow('aborted');
    expect(actions).not.toContain('finish');
  });
  it('разрешение отозвали во время загрузки: понятный текст, повтор начинается заново', async () => {
    reply.finish = () => json({ error: 'stopped' }, 409);
    const state: UploadProgress = {};
    const e = await send(state).catch(x => x);
    expect(homeworkError(e)).toMatch('разрешение на видео отозвано');
    expect(state.uploadedId).toBeUndefined();
  });
  it('сбой немедленного удаления не мешает: файлы удалит расписание', async () => {
    reply.cleanup = () => json({ error: 'storage' }, 502);
    await expect(cleanupVideos('p1')).resolves.toBeUndefined();
    expect(actions).toEqual(['cleanup']);
  });
});
