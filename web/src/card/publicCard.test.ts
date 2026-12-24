import { screen, waitFor } from '@testing-library/dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as card from '../lib/playerCard';
import * as photoCut from '../lib/photoCut';
import { cardTokenFromLocation, cardTokenFromPath, mountPublicCard } from './publicCard';

// Публичная страница карточки (К3, docs/PLAYER_CARD_PUBLIC_ACCEPTANCE.md П2.1–П2.2)
const TOK = 'a'.repeat(64);
const calls: { url: string; init: RequestInit }[] = [];
function api(reply: unknown, status = 200) {
  vi.stubEnv('VITE_SUPABASE_URL', 'http://fake.supabase');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (reply && typeof reply === 'object' && 'fail' in (reply as object)) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(reply), { status });
  }));
}
const mount = (path: string, hash = '') => {
  document.body.innerHTML = '<div id="root"></div>';
  const root = document.getElementById('root') as HTMLElement;
  mountPublicCard(root, path, hash);
  return root;
};

describe('адрес карточки с токеном после #', () => {
  it('токен из /card#<токен>: Cloudflare не может потерять его при переадресации', () => {
    expect(cardTokenFromLocation('/card', `#${TOK}`)).toBe(TOK);
    expect(cardTokenFromLocation('/card/', `#${TOK}`)).toBe(TOK);
    expect(cardTokenFromLocation('/card', '#abc')).toBeNull();
    expect(cardTokenFromLocation('/card', '')).toBeNull();
    expect(cardTokenFromLocation('/camp', `#${TOK}`)).toBeNull();
    expect(cardTokenFromLocation(`/card/${TOK}`, '')).toBe(TOK); // прежний вид адреса работает
  });

  it('страница по /card#<токен> запрашивает сервер с этим токеном', async () => {
    api({ group: 'U10-A', birth_year: 2018 });
    mount('/card', `#${TOK}`);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ tok: TOK });
  });
});

describe('адрес карточки', () => {
  it('токен берется только из /card/<токен>', () => {
    expect(cardTokenFromPath(`/card/${TOK}`)).toBe(TOK);
    expect(cardTokenFromPath(`/card/${TOK}/`)).toBe(TOK);
    expect(cardTokenFromPath('/card/abc')).toBeNull();
    expect(cardTokenFromPath(`/camp/${TOK}`)).toBeNull();
    expect(cardTokenFromPath('/card')).toBeNull();
    expect(cardTokenFromPath(`/card/${TOK}/x`)).toBeNull();
    expect(cardTokenFromPath(`/card/${'a'.repeat(24)}<script>`)).toBeNull();
  });
});

describe('публичная карточка: рисуется canvas без blob', () => {
  it('если canvas рисует, на странице сам canvas с описанием, картинки из blob нет', async () => {
    const ctx = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 100 }) : () => ({ addColorStop: () => undefined })), set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ctx) as never);
    vi.stubGlobal('Image', class { onload: () => void = () => {}; onerror: () => void = () => {}; set src(_v: string) { queueMicrotask(() => this.onerror()); } });
    const createUrl = vi.fn(() => 'blob:x');
    URL.createObjectURL = createUrl;
    api({ first_name: 'Аня', group: 'U10-A' });
    const root = mount('/card', `#${TOK}`);
    await waitFor(() => expect(root.querySelector('canvas.pcard')).not.toBeNull());
    expect(root.querySelector('canvas.pcard')?.getAttribute('aria-label')).toMatch(/Карточка игрока: Аня/);
    expect(root.querySelector('img')).toBeNull();
    expect(createUrl).not.toHaveBeenCalled();
  });
  it('этап 4, Т4: у другого клуба его название вместо KICKSTART; у Kickstart подпись прежняя', async () => {
    const texts: string[] = [];
    const ctx = new Proxy({}, { get: (_t, k) => k === 'fillText' ? (s: string) => { texts.push(s); } : k === 'measureText' ? () => ({ width: 10 }) : () => ({ addColorStop: () => {} }), set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    vi.stubGlobal('Image', class { onload: () => void = () => {}; onerror: () => void = () => {}; set src(_v: string) { queueMicrotask(() => this.onerror()); } });
    api({ first_name: 'Аня', club: 'Академия Б' });
    const root = mount('/card', `#${TOK}`);
    await waitFor(() => expect(root.querySelector('canvas.pcard')).not.toBeNull());
    expect(texts).toContain('АКАДЕМИЯ Б');
    expect(texts.join('')).not.toContain('KICKSTART');
    texts.length = 0;
    api({ first_name: 'Аня' });
    const k = mount('/card', `#${TOK}`);
    await waitFor(() => expect(k.querySelector('canvas.pcard')).not.toBeNull());
    expect(texts).toContain('KICKSTART');
  });
});

describe('публичная карточка', () => {
  beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); }); // jsdom не рисует: страница показывает те же поля текстом
  it('П2.2: включенные поля показываются, лишнего нет; запросы анонимные, без кэша и без referrer', async () => {
    api({ first_name: 'Аня', position: 'Нападающий', number: 10, group: 'U10-A', birth_year: 2016 });
    const root = mount(`/card/${TOK}`);
    await waitFor(() => expect(screen.getByLabelText(/Карточка игрока: Аня/)).toBeInTheDocument());
    const t = root.textContent ?? '';
    expect(t).toContain('Нападающий');
    expect(t).toContain('U10-A');
    expect(t).toContain('Номер 10');
    expect(t).toContain('Год рождения 2016');
    // дополнения: только цвет клуба (0394) и фото, если родитель его включил (0389)
    expect(calls.map(c => c.url)).toEqual(['http://fake.supabase/rest/v1/rpc/public_player_card', 'http://fake.supabase/rest/v1/rpc/public_card_color', 'http://fake.supabase/rest/v1/rpc/public_card_photo']);
    for (const c of calls) {
      expect(JSON.parse(String(c.init.body))).toEqual({ tok: TOK });
      expect(c.init.cache).toBe('no-store');
      expect(c.init.credentials).toBe('omit');
      expect(c.init.referrerPolicy).toBe('no-referrer');
      expect((c.init.headers as Record<string, string>).Authorization).toBeUndefined();
    }
  });

  it('П2.2: отсутствующее поле не превращается в нуль или прочерк', async () => {
    api({ group: 'U10-A' });
    const root = mount(`/card/${TOK}`);
    await waitFor(() => expect(screen.getByLabelText(/Карточка игрока: Игрок/)).toBeInTheDocument());
    const t = root.textContent ?? '';
    expect(t).not.toMatch(/Номер|Год рождения|—|undefined|null/);
  });

  it('П2.2: неизвестная, отключенная и устаревшая ссылка выглядят одинаково (null)', async () => {
    api(null);
    const root = mount(`/card/${TOK}`);
    await waitFor(() => expect(screen.getByText('Ссылка не работает')).toBeInTheDocument());
    expect(root.textContent).not.toMatch(/отключ|удал|неактив/i);
    expect(root.textContent).toContain('Код: S'); // ответ сервера пуст: безопасный код для разбора, причину не раскрывает
  });

  it('П2.2: неверный адрес не вызывает сервер', async () => {
    api({});
    mount('/card/abc');
    expect(screen.getByText('Ссылка не работает')).toBeInTheDocument();
    expect(document.body.textContent).toContain('Код: P'); // в адресе нет токена
    expect(calls).toHaveLength(0);
  });

  it('П2.4: сбой сети и ошибка сервера дают повтор, не «ссылка не работает»', async () => {
    api({ fail: true });
    mount(`/card/${TOK}`);
    await waitFor(() => expect(screen.getByText('Не удалось загрузить карточку')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    api({ message: 'boom' }, 500);
    mount(`/card/${TOK}`);
    await waitFor(() => expect(screen.getByText('Не удалось загрузить карточку')).toBeInTheDocument());
  });

  it('текст из базы выводится как текст, разметка не создается', async () => {
    api({ first_name: '<img src=x onerror=alert(1)>' });
    const root = mount(`/card/${TOK}`);
    await waitFor(() => expect(root.textContent).toContain('<img src=x'));
    expect(root.querySelector('img[src="x"]')).toBeNull();
  });

  it('неузнаваемый ответ не рисуется', async () => {
    api({ number: 'десять' });
    mount(`/card/${TOK}`);
    await waitFor(() => expect(screen.getByText('Не удалось загрузить карточку')).toBeInTheDocument());
  });
});

describe('публичная карточка: стиль и фамилия (0283)', () => {
  beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
  it('К1: фамилия и стиль приходят с сервера: фамилия выводится текстом, ответ принимается', async () => {
    api({ first_name: 'Аня', last_name: 'Петрова', theme: 'premium', group: 'U10-A' });
    const root = mount('/card', `#${TOK}`);
    await waitFor(() => expect(root.querySelector('h1')?.textContent).toBe('Аня Петрова'));
  });
  it('К1: без фамилии в ответе только имя', async () => {
    api({ first_name: 'Аня', theme: 'classic' });
    const root = mount('/card', `#${TOK}`);
    await waitFor(() => expect(root.querySelector('h1')?.textContent).toBe('Аня'));
  });
  it('К1: неизвестный стиль не ломает страницу', async () => {
    api({ first_name: 'Аня', theme: 'gold' });
    const root = mount('/card', `#${TOK}`);
    await waitFor(() => expect(root.querySelector('h1')?.textContent).toBe('Аня'));
  });
  it('К1: карточка рисуется стилем ссылки; неизвестный и пустой стиль дают Классику', async () => {
    const themes: string[] = [];
    vi.spyOn(card, 'drawCard').mockImplementation(async m => { themes.push(m.theme); return document.createElement('canvas'); });
    for (const t of ['premium', 'dynamic', 'gold', undefined]) {
      api({ first_name: 'Аня', ...(t ? { theme: t } : {}) });
      mount('/card', `#${TOK}`);
      await waitFor(() => expect(themes.length).toBeGreaterThan(['premium', 'dynamic', 'gold', undefined].indexOf(t as never)));
    }
    expect(themes).toEqual(['premium', 'dynamic', 'classic', 'classic']);
  });
});

describe('публичная карточка: цвет клуба (0394, Ц22)', () => {
  const colorOf = async (answer: () => Promise<Response>) => {
    const colors: (string | null | undefined)[] = [];
    vi.spyOn(card, 'drawCard').mockImplementation(async m => { colors.push(m.color); return document.createElement('canvas'); });
    vi.stubGlobal('fetch', vi.fn((url: string) => (url.endsWith('/public_card_color') ? answer() : Promise.resolve(new Response(JSON.stringify({ first_name: 'Аня' }), { status: 200 })))));
    const root = mount(`/card/${TOK}`);
    await waitFor(() => expect(root.querySelector('canvas.pcard')).not.toBeNull());
    return colors;
  };
  it('карточка рисуется один раз и сразу в цвете клуба', async () => {
    expect(await colorOf(async () => new Response('"#c8102e"', { status: 200 }))).toEqual(['#c8102e']);
  });
  it('нет цвета, миграция не применена, сбой сети, чужое значение: стандартная карточка', async () => {
    expect(await colorOf(async () => new Response('null', { status: 200 }))).toEqual([null]);
    expect(await colorOf(async () => new Response('{"code":"PGRST202"}', { status: 404 }))).toEqual([null]);
    expect(await colorOf(async () => { throw new Error('net'); })).toEqual([null]);
    expect(await colorOf(async () => new Response('"red"', { status: 200 }))).toEqual([null]);
  });
});

describe('публичная карточка: фото ребенка (0389)', () => {
  const JPEG = '/9j/4AAQSkZJRg==';
  const drawn = async (answer: () => Promise<Response>, broken = false, mask: () => Promise<Response> = async () => new Response('null')) => {
    const urls: (string | null)[] = [];
    vi.spyOn(card, 'drawCard').mockImplementation(async (_m, u) => { urls.push(u ?? null); if (u && broken) throw new Error('photo'); return document.createElement('canvas'); });
    vi.stubGlobal('fetch', vi.fn((url: string) => (url.endsWith('/public_card_photo') ? answer() : url.endsWith('/public_card_photo_mask') ? mask() : Promise.resolve(new Response(url.endsWith('/public_card_color') ? 'null' : JSON.stringify({ first_name: 'Аня' }), { status: 200 })))));
    const root = mount('/card', `#${TOK}`);
    await waitFor(() => expect(root.querySelector('canvas.pcard')).not.toBeNull());
    return urls;
  };
  const ok = (v: unknown) => async () => new Response(JSON.stringify(v), { status: 200 });
  it('фото с сервера рисуется на карточке', async () => {
    expect(await drawn(ok(JPEG))).toEqual([`data:image/jpeg;base64,${JPEG}`]);
  });
  it('фото выключено, миграция не применена, сбой сети, не base64: карточка без фото', async () => {
    expect(await drawn(ok(null))).toEqual([null]);
    expect(await drawn(async () => new Response('{"code":"PGRST202"}', { status: 404 }))).toEqual([null]);
    expect(await drawn(async () => { throw new Error('net'); })).toEqual([null]);
    expect(await drawn(ok('javascript:alert(1)'))).toEqual([null]);
  });
  it('Ф3.11: родитель убрал фон: рисуется игрок без фона; без контура, без 0449 и при сбое наложения обычное фото', async () => {
    const jpeg = `data:image/jpeg;base64,${JPEG}`;
    const cut = vi.spyOn(photoCut, 'cutPhoto').mockResolvedValue('data:image/png;base64,cut');
    expect(await drawn(ok(JPEG), false, ok(JPEG))).toEqual(['data:image/png;base64,cut']);
    expect(await drawn(ok(JPEG), false, ok(null))).toEqual([jpeg]);
    expect(await drawn(ok(JPEG), false, async () => new Response('{"code":"PGRST202"}', { status: 404 }))).toEqual([jpeg]);
    cut.mockResolvedValue(null);
    expect(await drawn(ok(JPEG), false, ok(JPEG))).toEqual([jpeg]);
  });
  it('фото не открылось: карточка рисуется без фото', async () => {
    expect(await drawn(ok(JPEG), true)).toEqual([`data:image/jpeg;base64,${JPEG}`, null]);
  });
});
