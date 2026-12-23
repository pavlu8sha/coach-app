import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { setClubColor } from '../ui/telegram-theme';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import About from './About';
import { Rail, telegramPostUrl } from './GuestHome';
import { seedClubProfile } from '../lib/clubProfile';
import { KICKSTART_PROFILE } from '../test/clubProfileFixture';

// Условия приемки: docs/GUEST_ABOUT_V3_ACCEPTANCE.md (#1258)
const renderGuest = (role: 'guest' | null = 'guest', onChangeRole = () => undefined) => render(<About role={role} onChangeRole={onChangeRole} />);

describe('#1258 гостевая «О клубе» V3', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('В1–В3: шапка, одна кнопка записи, чат администратора и выбор роли', () => {
    let chose = false;
    renderGuest('guest', () => { chose = true; });
    // клубный логотип (не KICKSAPP), декоративный: рядом тот же текст в заголовке
    expect(document.querySelector('.gv-brand img')).toHaveAttribute('src', '/img/club-logo.jpg');
    expect(screen.queryByRole('img', { name: 'KICKSAPP' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'FC KickStart Tbilisi' })).toBeInTheDocument();
    expect(screen.getByText('Детская футбольная школа')).toBeInTheDocument();
    expect(screen.getByText('Первая тренировка')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Записаться на пробную' })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Написать администратору' })).toHaveAttribute('href', 'https://t.me/fc_kickstart_tbs_admin');
    fireEvent.click(screen.getByRole('button', { name: /^Выбрать роль/ }));
    expect(chose).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Записаться на пробную' }));
    expect(screen.getByRole('button', { name: 'Назад' })).toBeInTheDocument();
  });

  it('публичный вход: те же блоки, заявки не проверяются', () => {
    renderGuest(null);
    expect(screen.getByRole('button', { name: 'Записаться на пробную' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Жизнь клуба' })).toBeInTheDocument();
    expect(fake.rpcCalls('my_trials')).toHaveLength(0);
  });

  it('В5–В6: филиалы с картами и две плитки дополнительных тренировок', () => {
    renderGuest();
    const maps = ['Red Garden', 'Ortachala', 'Isani'].map(n => screen.getByRole('link', { name: `${n}: Открыть на карте` }));
    expect(maps[0]).toHaveAttribute('href', 'https://www.google.com/maps?q=41.724328,44.755409');
    expect(maps[1]).toHaveAttribute('href', 'https://maps.app.goo.gl/o1VdhsCw8cdAWUq4A');
    expect(maps[2]).toHaveAttribute('href', 'https://maps.app.goo.gl/cSQRGNk3Ug1UBedx8');
    fireEvent.click(screen.getByRole('button', { name: /^Индивидуальные/ }));
    expect(screen.getByRole('heading', { name: 'Индивидуальные тренировки' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    fireEvent.click(screen.getByRole('button', { name: /^Вратарские/ }));
    expect(screen.getByRole('heading', { name: 'Вратарские тренировки' })).toBeInTheDocument();
  });

  it('В7: «Тренеры» ведут в чат администратора, имен тренеров нет', () => {
    renderGuest();
    const rail = screen.getByRole('group', { name: 'Тренеры' });
    const links = within(rail).getAllByRole('link');
    expect(links).toHaveLength(2);
    links.forEach(a => expect(a).toHaveAttribute('href', 'https://t.me/fc_kickstart_tbs_admin'));
    expect(within(rail).getAllByText(/Узнать, кто ведет/)).toHaveLength(2);
  });

  it('В8–В9: «Сейчас в клубе» и «Жизнь клуба»: сборы и чемпионаты не повторяются', () => {
    renderGuest();
    const now = screen.getByRole('group', { name: 'Сейчас в клубе' });
    expect(within(now).getByText('2–9 января · Hotel Surami')).toBeInTheDocument();
    fireEvent.click(within(now).getByRole('button', { name: /Winter Camp 2027/ }));
    expect(screen.getByText('Зимняя атмосфера. Футбольный характер.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Сейчас в клубе' })).getByRole('button', { name: /^Чемпионаты/ }));
    expect(screen.getByRole('heading', { name: 'Чемпионаты сезона 2026/27' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.queryByRole('button', { name: /^Зимние сборы/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Где играют/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Наш канал' })).toHaveAttribute('href', 'https://t.me/fc_kickstart_tbs');
    fireEvent.click(screen.getByRole('button', { name: /^Все новости/ }));
    expect(screen.getByRole('heading', { name: 'Новости' })).toBeInTheDocument();
  });

  it('В10: экипировки нет', () => {
    renderGuest();
    expect(screen.queryByText(/Экипировка/)).toBeNull();
  });

  it('В4/Р5: ошибка проверки заявок показывает «Повторить» и не блокирует запись, контакты и карты', async () => {
    fake.rpc.my_trials = () => ({ error: { message: 'forbidden', code: '42501' } });
    renderGuest();
    expect(await screen.findByText('Не удалось проверить ваши заявки')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Мои заявки/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Записаться на пробную' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Написать администратору' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Isani: Открыть на карте' })).toBeInTheDocument();
    fake.rpc.my_trials = () => [{ id: 't1', stage: 'initial', revision: 1, full_name: 'Test Kid', birth_year: 2017, group_name: null, starts_at: null, instructions: null, applicant_name: null, applicant_birth: null, link_state: null }];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('button', { name: /^Мои заявки/ })).toBeInTheDocument();
  });

  it('Р3: лента листается стрелками на экране и клавишами ←/→', () => {
    renderGuest();
    const rail = screen.getByRole('group', { name: 'Сейчас в клубе' });
    const scrollBy = vi.fn();
    (rail as HTMLElement & { scrollBy: unknown }).scrollBy = scrollBy;
    fireEvent.click(screen.getAllByRole('button', { name: 'Вперед' })[1]);
    expect(scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ left: expect.any(Number) }));
    expect(scrollBy.mock.calls[0][0].left).toBeGreaterThan(0);
    fireEvent.keyDown(rail, { key: 'ArrowLeft' });
    expect(scrollBy.mock.calls[1][0].left).toBeLessThan(0);
    fireEvent.keyDown(rail, { key: 'ArrowRight' });
    expect(scrollBy.mock.calls[2][0].left).toBeGreaterThan(0);
    expect(rail).toHaveAttribute('tabindex', '0');
  });

  it('Р3: у ленты с одним элементом стрелок нет, пустой ленты нет', () => {
    const { rerender } = render(<Rail title="Одна" items={[<span key="a">A</span>]} />);
    expect(screen.getByRole('group', { name: 'Одна' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Вперед' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Назад' })).toBeNull();
    rerender(<Rail title="Одна" items={[]} />);
    expect(screen.queryByRole('group', { name: 'Одна' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Одна' })).toBeNull();
  });

  it('Р4: при ошибке фото блок показывает штатную обложку и остается нажимаемым', async () => {
    class BrokenImage {
      onerror: (() => void) | null = null;
      set src(_: string) { queueMicrotask(() => this.onerror?.()); }
    }
    vi.stubGlobal('Image', BrokenImage);
    renderGuest();
    await screen.findByRole('button', { name: /Winter Camp 2027/ });
    await vi.waitFor(() => expect(document.querySelectorAll('.gv-spot .gv-art')).toHaveLength(2));
    expect(document.querySelector<HTMLElement>('.gv-hero')?.style.background).not.toContain('url(');
    expect(screen.getByRole('button', { name: 'Записаться на пробную' })).toBeInTheDocument();
  });

  it('Ц21: обложка и надпись на кнопке в цвете клуба; без цвета прежние', async () => {
    // без фото: jsdom не разбирает фон с url(), вид с фото проверен снимком в Chromium
    vi.stubGlobal('Image', class { onerror: (() => void) | null = null; set src(_: string) { queueMicrotask(() => this.onerror?.()); } });
    const hero = () => document.querySelector<HTMLElement>('.gv-hero')!;
    renderGuest();
    await vi.waitFor(() => expect(hero().style.background).toContain('gradient'));
    const before = hero().style.background;
    expect(hero().style.getPropertyValue('--gv-ink')).toBe('');
    act(() => setClubColor('#c8102e'));
    expect(hero().style.background).not.toBe(before);
    expect(hero().style.getPropertyValue('--gv-ink')).toMatch(/^#[0-9a-f]{6}$/);
    act(() => setClubColor(null));
    expect(hero().style.background).toBe(before);
    expect(hero().style.getPropertyValue('--gv-ink')).toBe('');
  });

  it('Рг1: тренер без групп видит прежний главный экран', () => {
    render(<About role="coach" onChangeRole={() => undefined} />);
    expect(screen.queryByText('Первая тренировка')).toBeNull();
    expect(screen.getByRole('button', { name: /^Филиалы/ })).toBeInTheDocument();
  });

  it('Я1: родитель в кабинете: тот же вид без записи на пробную, с экипировкой, без материалов', () => {
    render(<About role="parent" cabinet onBack={() => undefined} onOrder={() => undefined} onChangeRole={() => undefined} />);
    expect(screen.queryByText('Первая тренировка')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Записаться на пробную' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Написать администратору' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Выбрать роль|Сменить роль/ })).toBeNull();
    expect(screen.getByRole('group', { name: 'Тренеры' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Сейчас в клубе' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Экипировка/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Все новости/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Материалы клуба/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Наш канал' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Индивидуальные/ }));
    expect(screen.getByText(/Запись на занятия/)).toBeInTheDocument(); // у родителя запись в приложении, а не чат
  });

  it('Я2: ребенок: без чата администратора и тренеров, со сменой роли и экипировкой', () => {
    let changed = false;
    render(<About role="child" onChangeRole={() => { changed = true; }} />);
    expect(screen.queryByText('Первая тренировка')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Написать администратору' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Тренеры' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Экипировка/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Материалы клуба/ })).toBeInTheDocument();
    expect(fake.rpcCalls('my_trials')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /^Сменить роль/ }));
    expect(changed).toBe(true);
  });

  it('Я3: родитель с подтвержденной заявкой видит «Мои заявки»', async () => {
    fake.rpc.my_trials = () => [{ id: 't1', stage: 'initial', revision: 1, full_name: 'Test Kid', birth_year: 2017, group_name: null, starts_at: null, instructions: null, applicant_name: null, applicant_birth: null, link_state: null }];
    render(<About role="parent" cabinet onBack={() => undefined} onChangeRole={() => undefined} />);
    expect(await screen.findByRole('button', { name: /^Мои заявки/ })).toBeInTheDocument();
  });

  const news = (id: string, title: string, at: string) => ({ id, slug: null, title, body: `Текст ${title}`, audience: 'both', status: 'published', sort_order: 1, author_id: 'u', author_name: 'Admin', editor_id: null, editor_name: null, link_url: null, link_label: null, created_at: at, updated_at: at, published_at: at, section: 'news' });

  it('Н1: «Жизнь клуба» показывает два последних опубликованных материала из «Новостей», открытие ведет в статью и «Назад» в список', async () => {
    fake.db.club_articles = [
      news('a1', 'Победа U10', '2026-12-10T10:00:00Z'),
      news('a2', 'Набор в группы', '2026-12-12T10:00:00Z'),
      { ...news('a3', 'Черновик', '2026-12-13T10:00:00Z'), status: 'draft' },
      { ...news('a4', 'Для родителей', '2026-12-14T10:00:00Z'), audience: 'parent' },
    ];
    renderGuest();
    const first = await screen.findByRole('button', { name: /Набор в группы/ });
    expect(screen.getByRole('button', { name: /Победа U10/ })).toBeInTheDocument();
    expect(screen.queryByText('Черновик')).toBeNull();
    expect(screen.queryByText('Для родителей')).toBeNull();
    fireEvent.click(first);
    expect(await screen.findByRole('heading', { name: 'Набор в группы' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(await screen.findByRole('heading', { name: 'Новости' })).toBeInTheDocument();
  });

  it('Н3: новость со ссылкой на пост канала открывает пост в Telegram, а чужая ссылка и новость без ссылки ведут в статью', async () => {
    fake.db.club_articles = [
      { ...news('a1', 'Пост канала', '2026-12-14T10:00:00Z'), link_url: 'https://t.me/fc_kickstart_tbs/123' },
      { ...news('a2', 'Внешняя ссылка', '2026-12-12T10:00:00Z'), link_url: 'https://example.com/x' },
    ];
    renderGuest();
    const post = await screen.findByRole('link', { name: /Пост канала/ });
    expect(post).toHaveAttribute('href', 'https://t.me/fc_kickstart_tbs/123');
    expect(post).toHaveAttribute('target', '_blank');
    expect(screen.queryByRole('link', { name: /Внешняя ссылка/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Внешняя ссылка/ }));
    expect(await screen.findByRole('heading', { name: 'Внешняя ссылка' })).toBeInTheDocument();
  });

  it('Н4: только https-ссылки на t.me и telegram.me считаются постом канала', () => {
    expect(telegramPostUrl('https://t.me/fc_kickstart_tbs/5')).toBe('https://t.me/fc_kickstart_tbs/5');
    expect(telegramPostUrl('https://telegram.me/chan/5')).toBe('https://telegram.me/chan/5');
    for (const bad of [null, '', 'http://t.me/chan/5', 'https://t.me.evil.com/5', 'https://evil.com/t.me/5', 'javascript:alert(1)', 'https://t.me/a b']) expect(telegramPostUrl(bad), String(bad)).toBeNull();
  });

  it('Н2: нет материалов или ошибка загрузки: карточек нет, остальное работает', async () => {
    fake.db.club_articles = [];
    const { unmount } = renderGuest();
    await vi.waitFor(() => expect(document.querySelectorAll('.gv-skel')).toHaveLength(0));
    expect(document.querySelectorAll('.gv-topic')).toHaveLength(0);
    expect(screen.getByRole('button', { name: /^Все новости/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Записаться на пробную' })).toBeEnabled();
    unmount();
  });

  describe('Р-5–Р-8: главный блок родителя', () => {
    const renderParent = () => render(<About role="parent" cabinet onBack={() => undefined} onOrder={() => undefined} onChangeRole={() => undefined} />);
    const day = (d: number) => new Date(Date.now() + d * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Tbilisi' });
    const camp = (over: Record<string, unknown> = {}) => ({ id: 'c1', club_id: 'k1', active: true, starts_on: day(20), ends_on: day(27), full_payment_deadline: day(3), ...over });

    it('Р-6: запись на сбор открыта: «Зимние сборы» и «Записать ребенка» ведет в сборы', async () => {
      fake.db.camps = [camp()];
      fake.db.player_guardians = [{ user_id: 'u', players: { id: 'p1', full_name: 'Аня Первая' } }];
      renderParent();
      const btn = await screen.findByRole('button', { name: 'Записать ребенка' });
      expect(screen.getByText('Зимние сборы')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Пригласить на пробную' })).toBeNull();
      fireEvent.click(btn);
      expect(screen.getByRole('button', { name: 'Назад' })).toBeInTheDocument();
    });

    it('Р-7: срок оплаты прошел или сбор неактивен: приглашение друга через окно «Поделиться» Telegram', async () => {
      fake.db.camps = [camp({ full_payment_deadline: day(-1) }), camp({ id: 'c2', active: false, full_payment_deadline: day(10) })];
      const openTelegramLink = vi.fn();
      (window as any).Telegram = { WebApp: { initData: 'x', openTelegramLink } };
      try {
        renderParent();
        fireEvent.click(await screen.findByRole('button', { name: 'Пригласить на пробную' }));
        expect(screen.getByText('Приведите друга')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Записать ребенка' })).toBeNull();
        expect(openTelegramLink).toHaveBeenCalledTimes(1);
        const url = new URL(openTelegramLink.mock.calls[0][0]);
        expect(url.origin + url.pathname).toBe('https://t.me/share/url');
        expect(url.searchParams.get('url')).toBe('https://t.me/kicksapp');
      } finally { delete (window as any).Telegram; }
    });

    it('Д7: без бота в паспорте кнопки «Пригласить на пробную» нет', async () => {
      seedClubProfile({ ...KICKSTART_PROFILE, botUsername: null });
      fake.db.camps = [camp({ full_payment_deadline: day(-1) })];
      renderParent();
      expect(await screen.findByText('Приведите друга')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Пригласить на пробную' })).toBeNull();
    });

    it('Р-7: вне Telegram ссылка открывается в новом окне; без срока оплаты считается дата начала', async () => {
      fake.db.camps = [camp({ full_payment_deadline: null, starts_on: day(-2) })];
      const open = vi.fn();
      vi.stubGlobal('open', open);
      renderParent();
      fireEvent.click(await screen.findByRole('button', { name: 'Пригласить на пробную' }));
      expect(open).toHaveBeenCalledWith(expect.stringContaining('https://t.me/share/url?url='), '_blank', 'noopener');
    });

    it('Р-7: обычный браузер с загруженным SDK Telegram открывает ссылку в новом окне (#1293)', async () => {
      fake.db.camps = [camp({ full_payment_deadline: day(-1) })];
      const openTelegramLink = vi.fn();
      const open = vi.fn();
      vi.stubGlobal('open', open);
      (window as any).Telegram = { WebApp: { initData: '', openTelegramLink } };
      try {
        renderParent();
        fireEvent.click(await screen.findByRole('button', { name: 'Пригласить на пробную' }));
        expect(openTelegramLink).not.toHaveBeenCalled();
        expect(open).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith(expect.stringContaining('https://t.me/share/url?url='), '_blank', 'noopener');
      } finally { delete (window as any).Telegram; }
    });

    it('Р-8: заглушка на время загрузки, ошибка дает приглашение; у гостя и ребенка блока нет', async () => {
      fake.db.camps = [camp()];
      fake.errors.camps = 'boom';
      const { unmount } = renderParent();
      expect(document.querySelector('.gv-hero.gv-skel')).not.toBeNull();
      await screen.findByRole('button', { name: 'Пригласить на пробную' });
      expect(document.querySelector('.gv-hero.gv-skel')).toBeNull();
      unmount();
      fake.errors = {};
      const g = renderGuest();
      expect(screen.queryByText('Приведите друга')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Записать ребенка' })).toBeNull();
      g.unmount();
      render(<About role="child" onChangeRole={() => undefined} />);
      expect(document.querySelector('.gv-hero')).toBeNull();
    });

    // #1295: «Записать ребенка» только если есть активный ребенок; ошибка списка детей кнопку не прячет
    const kid = (id: string, status: string) => ({ player_id: id, full_name: id, group_id: null, group_name: null, status });
    it.each([
      ['только бывший игрок', () => [kid('p1', 'inactive')], false],
      ['детей нет', () => [], false],
      ['активный и бывший', () => [kid('p1', 'inactive'), kid('p2', 'active')], true],
      ['ошибка загрузки детей', () => ({ error: { message: 'boom' } }), true],
    ] as const)('Р-9: сбор открыт, %s', async (_name, children, shown) => {
      fake.db.camps = [camp()];
      fake.rpc.my_children = children;
      renderParent();
      if (shown) {
        expect(await screen.findByRole('button', { name: 'Записать ребенка' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Пригласить на пробную' })).toBeNull();
      } else {
        expect(await screen.findByRole('button', { name: 'Пригласить на пробную' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Записать ребенка' })).toBeNull();
        expect(screen.queryByText('Зимние сборы')).toBeNull();
      }
    });
  });
});
