import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { checkVideoFile, homeworkError, loadHomeworkState, sendVideo, videoMime, youtubeId, type UploadProgress } from './homework';

// Условия: docs/HOMEWORK_ACCEPTANCE.md
describe('ссылка на видеоурок', () => {
  it('понимает обычные формы YouTube и отвергает чужие адреса', () => {
    for (const u of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3', 'https://youtu.be/dQw4w9WgXcQ?si=x', 'https://m.youtube.com/shorts/dQw4w9WgXcQ', 'https://youtube.com/embed/dQw4w9WgXcQ']) expect(youtubeId(u), u).toBe('dQw4w9WgXcQ');
    for (const u of ['', null, 'javascript:alert(1)', 'http://youtu.be/dQw4w9WgXcQ', 'https://youtube.com.evil.io/watch?v=dQw4w9WgXcQ', 'https://vimeo.com/1', 'https://youtu.be/short']) expect(youtubeId(u), String(u)).toBeNull();
  });
});

describe('файл видео (В1)', () => {
  const f = (name: string, type: string, size = 10) => ({ name, type, size });
  it('тип по MIME, а без него по расширению', () => {
    expect(videoMime(f('a.mov', 'video/quicktime'))).toBe('video/quicktime');
    expect(videoMime(f('IMG_1.MOV', ''))).toBe('video/quicktime');
    expect(videoMime(f('a.webm', 'video/webm;codecs=vp9'))).toBe('video/webm');
    expect(videoMime(f('a.mp4', 'image/png'))).toBeNull();
    expect(videoMime(f('a.avi', ''))).toBeNull();
  });
  it('ровно 50 МБ можно, на байт больше нельзя; пустой нельзя', () => {
    expect(checkVideoFile(f('a.mp4', 'video/mp4', 52428800))).toBeNull();
    expect(checkVideoFile(f('a.mp4', 'video/mp4', 52428801))).toMatch(/больше 50 МБ/);
    expect(checkVideoFile(f('a.mp4', 'video/mp4', 0))).toBe('Файл пустой.');
  });
});

describe('состояние раздела (Э1)', () => {
  it('функции нет в базе или пустой ответ: null, без исключения', async () => {
    fake.rpc.homework_state = () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.homework_state' } });
    expect(await loadHomeworkState()).toBeNull();
    fake.rpc.homework_state = () => null;
    expect(await loadHomeworkState()).toBeNull();
  });
  it('неизвестная ошибка не показывается сырым текстом', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(homeworkError(new Error('relation "secret" does not exist'))).not.toMatch(/secret/);
  });
});

describe('отправка (В2, Э2)', () => {
  let puts: { url: string; body: FormData }[];
  let putStatus: number;
  let calls: Record<string, unknown>[];
  let finish: () => Response;
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  beforeEach(() => {
    puts = []; calls = []; putStatus = 200; finish = () => json({ status: 'pending' });
    vi.stubGlobal('fetch', vi.fn(async (_u: string, o: RequestInit) => {
      const b = JSON.parse(String(o.body)); calls.push(b);
      return b.action === 'begin' ? json({ id: 's1', url: 'http://up/1' }) : finish();
    }));
    vi.stubGlobal('XMLHttpRequest', class {
      upload: { onprogress?: (e: object) => void } = {}; status = 0; url = '';
      onload?: () => void; onerror?: () => void; onabort?: () => void;
      open(_m: string, u: string) { this.url = u; }
      abort() { this.onabort?.(); }
      send(body: FormData) { puts.push({ url: this.url, body }); this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 }); this.status = putStatus; if (putStatus) this.onload?.(); }
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  const file = new File(['12345'], 'a.MOV', { type: '' });
  const run = (state: UploadProgress = {}, signal = new AbortController().signal, seen: number[] = []) => sendVideo({ player: 'p', task: 't', file, state, onProgress: n => seen.push(n), signal });

  it('начало, файл с верным типом, проверка сервером; процент сообщается', async () => {
    const seen: number[] = [];
    await run({}, undefined, seen);
    expect(calls).toEqual([{ action: 'begin', player: 'p', task: 't', size: 5, mime: 'video/quicktime' }, { action: 'finish', id: 's1' }]);
    expect((puts[0].body.get('') as File).type).toBe('video/quicktime');
    expect(seen).toEqual([50, 100]);
  });
  it('сбой связи на проверке: повтор не отправляет файл второй раз', async () => {
    const state: UploadProgress = {};
    finish = () => { throw new TypeError('Failed to fetch'); };
    await expect(run(state)).rejects.toThrow('network');
    finish = () => json({ status: 'pending' });
    await run(state);
    expect(puts).toHaveLength(1);
    expect(calls.map(c => c.action)).toEqual(['begin', 'finish', 'finish']);
  });
  it('сервер отверг файл: повтор начинает заново', async () => {
    const state: UploadProgress = {};
    finish = () => json({ error: 'not_video' }, 400);
    await expect(run(state)).rejects.toThrow('not_video');
    expect(state.uploadedId).toBeUndefined();
  });
  it('хранилище не приняло файл: проверка не вызывается', async () => {
    putStatus = 400;
    await expect(run()).rejects.toThrow('not_uploaded');
    expect(calls.map(c => c.action)).toEqual(['begin']);
  });
  it.each([
    [503, 'Видео временно недоступны'],
    [507, 'Сейчас недостаточно места для видео'],
  ])('ответ хранилища %s даёт понятную ошибку, не вызывая проверку незагруженного файла', async (status, message) => {
    putStatus = status;
    const error = await run().catch(e => e);
    expect(homeworkError(error)).toContain(message);
    expect(calls.map(c => c.action)).toEqual(['begin']);
  });
  it('уход с экрана обрывает отправку', async () => {
    putStatus = 0;
    const ctl = new AbortController();
    const p = run({}, ctl.signal);
    await vi.waitFor(() => expect(puts).toHaveLength(1));
    ctl.abort();
    await expect(p).rejects.toThrow('aborted');
    expect(calls.map(c => c.action)).toEqual(['begin']);
  });
});
