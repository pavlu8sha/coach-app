import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { KICKSTART_PROFILE, KICKSTART_ROW } from '../test/clubProfileFixture';
import { resetClubProfileCache, seedClubProfile } from '../lib/clubProfile';
import About from './About';
import TrialForm from './TrialForm';
import PaymentInfo from './PaymentInfo';
import { inviteUrl } from './GuestHome';
import { FALLBACK_PAYMENT_INFO } from '../lib/paymentInfo';

// Условия приемки: docs/CLUB_PASSPORT_ACCEPTANCE.md, Э3–Э7 (#1236 этап 1а).
const KICKSTART_URL = /fc_kickstart|coach_siordia|maps\.app\.goo\.gl|google\.com\/maps/;
const kickstartLinks = () => Array.from(document.querySelectorAll('a')).filter(a => KICKSTART_URL.test(a.getAttribute('href') ?? ''));
const guest = () => render(<About role="guest" onChangeRole={() => undefined} />);

const CLUB_B = {
  clubId: 'club-b', title: 'Академия Б', shortTitle: null, logoUrl: null, channelUrl: 'https://t.me/academy_b', adminChatUrl: 'https://t.me/academy_b_admin',
  installmentChatUrl: 'https://t.me/academy_b_pay', botUsername: 'academy_b_bot', inviteCode: null, branches: [{ name: 'Центр', map: 'https://maps.example/center' }, { name: 'Парк', map: null }],
};

describe('#1236 паспорт клуба на экранах', () => {
  it('Э7: Kickstart видит прежнее название, чат, канал и три филиала', () => {
    guest();
    expect(screen.getByRole('heading', { level: 1, name: 'FC KickStart Tbilisi' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Написать администратору' })).toHaveAttribute('href', 'https://t.me/fc_kickstart_tbs_admin');
    expect(screen.getByRole('link', { name: 'Наш канал' })).toHaveAttribute('href', 'https://t.me/fc_kickstart_tbs');
    expect(screen.getAllByRole('link', { name: /: Открыть на карте$/ })).toHaveLength(3);
  });

  it('Э3: второй клуб видит свое название, контакты и филиалы, ничего от Kickstart', () => {
    seedClubProfile(CLUB_B);
    guest();
    expect(screen.getByRole('heading', { level: 1, name: 'Академия Б' })).toBeInTheDocument();
    expect(screen.queryByText(/KickStart/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Написать администратору' })).toHaveAttribute('href', 'https://t.me/academy_b_admin');
    expect(screen.getByRole('link', { name: 'Наш канал' })).toHaveAttribute('href', 'https://t.me/academy_b');
    expect(screen.getByRole('link', { name: 'Центр: Открыть на карте' })).toHaveAttribute('href', 'https://maps.example/center');
    expect(screen.getByText('Парк')).toBeInTheDocument();
    // этап 4 (Т3): индивидуальные и вратарские тренировки описаны только для Kickstart, блока «Тренеры» у другого клуба нет
    expect(screen.queryByRole('group', { name: 'Тренеры' })).toBeNull();
    expect(kickstartLinks()).toEqual([]);
  });

  it('Э4: пустой паспорт (новая установка): ни названия, ни ссылок Kickstart; экран работает', () => {
    seedClubProfile(null);
    guest();
    expect(screen.queryByText(/KickStart/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'Написать администратору' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Наш канал' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Тренеры' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Филиалы' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Записаться на пробную' })).toBeInTheDocument();
    expect(kickstartLinks()).toEqual([]);
  });

  it('Э5: загрузка: заголовок занят пустым местом, чужого названия нет; затем паспорт', async () => {
    resetClubProfileCache();
    let release!: (v: unknown) => void;
    fake.rpc.club_profile = () => new Promise(ok => { release = ok; });
    guest();
    const h1 = document.querySelector('.gv-brand h1');
    expect(h1).toHaveAttribute('aria-hidden', 'true');
    expect(h1?.textContent).toBe('\u00a0');
    expect(kickstartLinks()).toEqual([]);
    await waitFor(() => expect(fake.rpcCalls('club_profile')).toHaveLength(1));
    release([KICKSTART_ROW]);
    expect(await screen.findByRole('heading', { level: 1, name: 'FC KickStart Tbilisi' })).toBeInTheDocument();
  });

  it('Э5: ошибка загрузки: сообщение и «Повторить», ссылок нет; повтор показывает паспорт', async () => {
    resetClubProfileCache();
    fake.rpc.club_profile = () => ({ error: { message: 'boom' } });
    guest();
    const note = await screen.findByText(/Не удалось загрузить контакты клуба/);
    expect(kickstartLinks()).toEqual([]);
    fake.rpc.club_profile = () => [KICKSTART_ROW];
    fireEvent.click(within(note).getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('link', { name: 'Написать администратору' })).toHaveAttribute('href', 'https://t.me/fc_kickstart_tbs_admin');
    expect(screen.queryByText(/Не удалось загрузить контакты клуба/)).toBeNull();
  });

  it('Э3: филиалы в заявке на пробную из паспорта', () => {
    seedClubProfile(CLUB_B);
    render(<TrialForm startOpen />);
    const select = screen.getByRole('combobox', { name: 'Удобный филиал' });
    expect(within(select).getAllByRole('option').map(o => o.textContent)).toEqual(['Без предпочтений', 'Центр', 'Парк']);
  });

  it('Э3: контакт рассрочки в правилах оплаты из паспорта; без паспорта текст без ссылки', async () => {
    fake.db.payment_info = [{ details: FALLBACK_PAYMENT_INFO.details, rules: FALLBACK_PAYMENT_INFO.rules, updated_at: FALLBACK_PAYMENT_INFO.updatedAt }];
    const view = render(<PaymentInfo />);
    expect(await screen.findByRole('link', { name: '@coach_siordia' })).toHaveAttribute('href', KICKSTART_PROFILE.installmentChatUrl);
    view.unmount();
    seedClubProfile(null);
    render(<PaymentInfo />);
    expect(await screen.findByText(/@coach_siordia/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '@coach_siordia' })).toBeNull();
  });

  it('Э3: приглашение друга называет клуб из паспорта; без паспорта без названия', () => {
    expect(decodeURIComponent(inviteUrl('academy_b_bot', 'Академия Б')!)).toContain('Детская футбольная школа Академия Б: запишитесь');
    expect(decodeURIComponent(inviteUrl('academy_b_bot', null)!)).toContain('Детская футбольная школа: запишитесь');
    expect(decodeURIComponent(inviteUrl('academy_b_bot', null)!)).not.toContain('KickStart');
  });

  it('Д7: приглашение ведет в бота клуба из паспорта; без бота ссылки нет', () => {
    expect(new URL(inviteUrl('academy_b_bot', 'Академия Б')!).searchParams.get('url')).toBe('https://t.me/academy_b_bot');
    expect(inviteUrl(null, 'Академия Б')).toBeNull();
    expect(inviteUrl('', 'Академия Б')).toBeNull();
  });
});

// Э6: адреса Kickstart (канал, чат, рассрочка, карты филиалов) только в паспорте клуба, не в коде экранов.
const SOURCES = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../**/*.test.ts', '!../**/*.test.tsx', '!../test/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
describe('#1236 Э6: страж', () => {
  it('в исходниках экранов нет адресов Kickstart', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
    const hits = Object.entries(SOURCES).flatMap(([file, text]) => text.split('\n')
      .map((line, i) => (/https:\/\/t\.me\/(fc_kickstart_tbs|coach_siordia)|maps\.app\.goo\.gl|google\.com\/maps/.test(line) ? `${file}:${i + 1}` : null))
      .filter((x): x is string => x !== null));
    expect(hits).toEqual([]);
  });
});

describe('#1236 1б: приветствие и эмблема', () => {
  it('Б9: приветствие выбора роли из паспорта', async () => {
    const { default: RoleSelect } = await import('./RoleSelect');
    const v = render(<RoleSelect onDone={() => undefined} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Добро пожаловать в FC KickStart' })).toBeInTheDocument();
    v.unmount();
    seedClubProfile({ ...CLUB_B, shortTitle: null });
    const w = render(<RoleSelect onDone={() => undefined} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Добро пожаловать в Академия Б' })).toBeInTheDocument();
    w.unmount();
    seedClubProfile(null);
    render(<RoleSelect onDone={() => undefined} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Добро пожаловать' })).toBeInTheDocument();
  });

  it('Б10: эмблема Kickstart, своя эмблема, замена из «Фото клуба», без эмблемы — первая буква', async () => {
    const v = guest();
    expect(document.querySelector('.gv-brand img')).toHaveAttribute('src', '/img/club-logo.jpg');
    v.unmount();
    seedClubProfile({ ...CLUB_B, logoUrl: 'https://cdn.example/b.png' });
    const w = guest();
    expect(document.querySelector('.gv-brand img')).toHaveAttribute('src', 'https://cdn.example/b.png');
    w.unmount();
    seedClubProfile(CLUB_B);
    const x = guest();
    expect(document.querySelector('.gv-brand img')).toBeNull();
    expect(document.querySelector('.gv-logo-ph')).toHaveTextContent('А');
    x.unmount();
    seedClubProfile(null);
    const y = guest();
    expect(document.querySelector('.gv-brand img')).toBeNull();
    expect(document.querySelector('.gv-logo-ph')).toHaveTextContent('');
    y.unmount();
    fake.db.club_photos = [{ key: 'club-logo', data: 'data:image/jpeg;base64,AAAA' }];
    (await import('../lib/photos')).resetPhotoCache();
    seedClubProfile(CLUB_B);
    guest();
    await waitFor(() => expect(document.querySelector('.gv-brand img')).toHaveAttribute('src', 'data:image/jpeg;base64,AAAA'));
  });
});

// Д7, Д9: бот клуба и подписи без Kickstart (#1236 1д)
const SRC = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../**/*.test.ts', '!../**/*.test.tsx', '!../test/**', '!../i18n/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
describe('#1236 1д: страж ссылок на бота', () => {
  it('в коде экранов нет ссылки на бота Kickstart и подписи «Хочу в KickStart»', () => {
    const bad = Object.entries(SRC).filter(([, src]) => /t\.me\/kicksapp|Хочу в KickStart|kickstart-moi/i.test(src)).map(([f]) => f);
    expect(bad).toEqual([]);
  });
});
