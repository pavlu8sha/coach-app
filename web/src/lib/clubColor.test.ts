import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { supabase } from './supabase';
import { cleanColor, clubColorAuthEvent, clubColorSaved, resetClubColor, restoreClubColor, restoreTelegramColor } from './clubColor';

// Условия: docs/CLUB_THEME_ACCEPTANCE.md, Ц12, Ц16–Ц19
const RED = '#c8102e';
const GREEN = '#00843d';
const STORE = 'ks-club-color';
const fill = () => document.documentElement.style.getPropertyValue('--ks-fill');
const user = (id: string) => ({ user: { id } });
const remember = (uid: string, color: string, tg: number | null = null) => localStorage.setItem(STORE, JSON.stringify({ uid, tg, color }));
const tick = () => new Promise(r => { setTimeout(r, 0); });
/** Ответы сервера, которыми управляет тест: порядок и задержка. */
function manualRpc() {
  const answers: ((v: unknown) => void)[] = [];
  vi.spyOn(supabase, 'rpc').mockImplementation((() => new Promise(r => { answers.push(r); })) as never);
  return answers;
}
const telegram = (id: number) => {
  (window as unknown as { Telegram?: unknown }).Telegram = { WebApp: { initData: 'x', initDataUnsafe: { user: { id } }, colorScheme: 'light', themeParams: {} } };
};

beforeEach(() => { localStorage.setItem('ks-theme', 'light'); });
afterEach(() => {
  delete (window as unknown as { Telegram?: unknown }).Telegram;
  resetClubColor();
  document.documentElement.removeAttribute('style');
});

describe('Цвет клуба на устройстве', () => {
  it('Ц16: первый вход берет цвет с сервера и запоминает его', async () => {
    fake.rpc.club_brand_color = () => RED;
    clubColorAuthEvent('SIGNED_IN', user('a'));
    expect(fill()).toBe('');
    await tick();
    expect(fill()).toBe(RED);
    expect(JSON.parse(localStorage.getItem(STORE)!)).toMatchObject({ uid: 'a', color: RED });
  });

  it('Ц16: повторное открытие красит сразу, до ответа сервера', async () => {
    remember('a', RED);
    fake.user = { id: 'a' } as never;
    manualRpc();
    await restoreClubColor();
    expect(fill()).toBe(RED);
  });

  it('Ц16: в Telegram свой цвет виден до входа, чужой нет', () => {
    remember('a', RED, 11);
    telegram(22);
    restoreTelegramColor();
    expect(fill()).toBe('');
    telegram(11);
    restoreTelegramColor();
    expect(fill()).toBe(RED);
  });

  it('Ц19: вне Telegram до входа цвет не показывается', () => {
    remember('a', RED, 11);
    restoreTelegramColor();
    expect(fill()).toBe('');
  });

  it('Ц17: A загрузил, вышел, B открыл: цвета A нет ни в одном кадре', async () => {
    const answers = manualRpc();
    clubColorAuthEvent('SIGNED_IN', user('a'));
    answers[0]({ data: RED, error: null });
    await tick();
    expect(fill()).toBe(RED);
    clubColorAuthEvent('SIGNED_OUT', null);
    expect(fill()).toBe('');
    expect(localStorage.getItem(STORE)).toBeNull();
    clubColorAuthEvent('SIGNED_IN', user('b'));
    expect(fill()).toBe('');
    answers[1]({ data: GREEN, error: null });
    await tick();
    expect(fill()).toBe(GREEN);
  });

  it('Ц17: смена пользователя без события выхода тоже сбрасывает цвет', () => {
    remember('a', RED);
    manualRpc();
    clubColorAuthEvent('SIGNED_IN', user('a'));
    expect(fill()).toBe(RED);
    clubColorAuthEvent('SIGNED_IN', user('b'));
    expect(fill()).toBe('');
    expect(localStorage.getItem(STORE)).toBeNull();
  });

  it('Ц17: поздний ответ для A не красит и не запоминается у B', async () => {
    const answers = manualRpc();
    clubColorAuthEvent('SIGNED_IN', user('a'));
    clubColorAuthEvent('SIGNED_OUT', null);
    clubColorAuthEvent('SIGNED_IN', user('b'));
    answers[0]({ data: RED, error: null });
    await tick();
    expect(fill()).toBe('');
    expect(localStorage.getItem(STORE)).toBeNull();
  });

  it('Ц12: ответ, начатый до сохранения, не возвращает старый цвет', async () => {
    const answers = manualRpc();
    clubColorAuthEvent('SIGNED_IN', user('a'));
    clubColorSaved(GREEN);
    answers[0]({ data: RED, error: null });
    await tick();
    expect(fill()).toBe(GREEN);
    expect(JSON.parse(localStorage.getItem(STORE)!)).toMatchObject({ uid: 'a', color: GREEN });
  });

  it('Ц18: ошибка сервера или сбой сети оставляет запомненный цвет', async () => {
    remember('a', RED);
    fake.rpc.club_brand_color = () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    clubColorAuthEvent('SIGNED_IN', user('a'));
    await tick();
    expect(fill()).toBe(RED);
    resetClubColor();
    vi.spyOn(supabase, 'rpc').mockImplementation((() => Promise.reject(new Error('network'))) as never);
    clubColorAuthEvent('SIGNED_IN', user('a'));
    await tick();
    expect(fill()).toBe(RED);
  });

  it('клуб вернул стандартный цвет: запомненный снимается', async () => {
    remember('a', RED);
    fake.rpc.club_brand_color = () => ({ data: null, error: null });
    clubColorAuthEvent('SIGNED_IN', user('a'));
    await tick();
    expect(fill()).toBe('');
    expect(localStorage.getItem(STORE)).toBeNull();
  });

  it('Ц18: испорченное хранилище и неверное значение сервера дают стандартную тему', async () => {
    localStorage.setItem(STORE, '{oops');
    fake.rpc.club_brand_color = () => 'red';
    clubColorAuthEvent('SIGNED_IN', user('a'));
    await tick();
    expect(fill()).toBe('');
    expect(cleanColor('#FFD100')).toBe('#ffd100');
    expect(cleanColor('#ffffff')).toBeNull();
  });
});
