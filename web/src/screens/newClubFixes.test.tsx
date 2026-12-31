import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { KICKSTART_PROFILE } from '../test/clubProfileFixture';
import { resetClubProfileCache, seedClubProfile, type ClubProfile } from '../lib/clubProfile';
import { CONSENT, consentFor } from '../lib/consent';
import { settingDef } from '../lib/clubSettings';
import { setClubZone } from '../lib/clubTime';
import { buildRows, detect, parseText } from '../lib/playersImport';
import { dirtyGuard } from '../nav';
import { SearchInput } from '../ui/components';
import About from './About';
import ClubPassportEditor from './ClubPassportEditor';
import CoachMatches from './CoachMatches';
import Coaches from './Coaches';
import Debtors from './Debtors';
import FirstSteps from './FirstSteps';
import Link from './Link';
import PaymentInfoEditor from './PaymentInfoEditor';
import TrainerRegistry from './TrainerRegistry';

// docs/NEW_CLUB_FIXES_ACCEPTANCE.md, раздел А
const B: ClubProfile = {
  clubId: 'club-b', title: 'Академия Варшава', shortTitle: null, logoUrl: null, channelUrl: null, adminChatUrl: null,
  installmentChatUrl: null, botUsername: 'shared_bot', inviteCode: 'club-b', branches: [],
};

describe('НК1: вводная фраза тренера без групп', () => {
  it('другой клуб: Тбилиси нет', async () => {
    seedClubProfile(B);
    render(<About role="coach" onChangeRole={() => {}} />);
    expect(await screen.findByText('Вы вошли как тренер')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Тбилиси');
  });
  it('паспорт не загружен: Тбилиси нет', async () => {
    resetClubProfileCache();
    fake.rpc.club_profile = () => ({ data: null, error: { message: 'x' } });
    render(<About role="coach" onChangeRole={() => {}} />);
    expect(await screen.findByText('Вы вошли как тренер')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Футбольная школа в Тбилиси');
  });
  it('Kickstart: фраза прежняя', async () => {
    render(<About role="coach" onChangeRole={() => {}} />);
    expect(await screen.findByText(/Футбольная школа в Тбилиси\./)).toBeInTheDocument();
  });
});

describe('НК2: политика другого клуба', () => {
  it.each(['ru', 'en', 'ka'] as const)('%s: без закона Грузии, право отзыва осталось', l => {
    const all = consentFor(B, l)!.sections.flatMap(s => s.blocks.flat()).join('\n');
    expect(all).not.toMatch(/Грузи|Georgia|საქართველო/);
    expect(all).toMatch({ ru: /Субъект данных имеет право отозвать согласие в любое время/, en: /The data subject has the right to withdraw consent at any time/, ka: /(^|\n)მონაცემთა სუბიექტს უფლება აქვს ნებისმიერ დროს გამოიხმოს თანხმობა/ }[l]);
    expect(consentFor(KICKSTART_PROFILE, l)).toBe(CONSENT[l]);
    expect(CONSENT[l].sections.flatMap(s => s.blocks.flat()).join('\n')).toMatch(/По закону Грузии субъект|Under the law of Georgia, the data subject|საქართველოს კანონის თანახმად, მონაცემთა სუბიექტს/);
  });
});

describe('НК3: «С чего начать»', () => {
  const full = () => {
    fake.db.groups = [{ id: 'g1' }]; fake.db.prices = [{ id: 'x' }]; fake.db.players = [{ id: 'p' }]; fake.db.weekly_schedule = [{ id: 's' }];
    fake.rpc.trainer_list = () => ({ groups: [], trainers: [{ id: 't' }] });
  };
  it('новый клуб: шаги видны, сделанное отмечено', async () => {
    seedClubProfile(B);
    fake.db.groups = [{ id: 'g1' }];
    fake.rpc.trainer_list = () => ({ groups: [], trainers: [] });
    render(<FirstSteps />);
    expect(await screen.findByText('С чего начать')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Создайте группы.*Готово/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Добавьте игроков/ })).not.toHaveTextContent('Готово');
    expect(screen.getByRole('button', { name: /Пригласите тренеров и родителей/ })).toBeInTheDocument();
  });
  it('«Скрыть» убирает карточку, и она не возвращается', async () => {
    seedClubProfile(B);
    fake.rpc.trainer_list = () => ({ groups: [], trainers: [] });
    const v = render(<FirstSteps />);
    fireEvent.click(await screen.findByRole('button', { name: 'Скрыть' }));
    expect(screen.queryByText('С чего начать')).toBeNull();
    v.unmount();
    render(<FirstSteps />);
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(screen.queryByText('С чего начать')).toBeNull();
  });
  it('все сделано: карточки нет', async () => {
    seedClubProfile({ ...B, adminChatUrl: 'https://t.me/b_admin' });
    full();
    render(<FirstSteps />);
    await waitFor(() => expect(screen.queryByText('С чего начать')).toBeNull());
    expect(localStorage.length).toBeGreaterThan(0);
  });
  it('Kickstart: карточки и запросов нет', async () => {
    render(<FirstSteps />);
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(screen.queryByText('С чего начать')).toBeNull();
    expect(fake.rpcCalls('trainer_list')).toHaveLength(0);
  });
  it('ошибка загрузки: карточки нет', async () => {
    seedClubProfile(B);
    fake.errors.groups = 'boom';
    fake.rpc.trainer_list = () => ({ groups: [], trainers: [] });
    render(<FirstSteps />);
    await waitFor(() => expect(screen.queryByText('С чего начать')).toBeNull());
  });
});

describe('НК4: контакт рядом со ссылкой-приглашением', () => {
  const warn = /в политике для родителей не будет контакта/;
  it('контакта нет: предупреждение', async () => {
    seedClubProfile(B);
    render(<ClubPassportEditor clubId="club-b" />);
    expect(await screen.findByText(warn)).toBeInTheDocument();
  });
  it('контакт есть: предупреждения нет', async () => {
    seedClubProfile({ ...B, adminChatUrl: 'https://t.me/b_admin' });
    render(<ClubPassportEditor clubId="club-b" />);
    await screen.findByText('Паспорт клуба');
    expect(screen.queryByText(warn)).toBeNull();
  });
});

describe('НК5: карточка тренера на экране доступа', () => {
  const free = { id: 't9', revision: 4, display_name: 'Старая карточка', status: 'active', user_id: null, account: null, assignments: [] };
  let trainers: unknown[];
  beforeEach(() => {
    trainers = [];
    fake.db.users = [{ id: 'u1', telegram_id: 5002, display_name: 'Марек Тренер', chosen_role: 'coach', is_admin: false }];
    fake.db.groups = [{ id: 'g1', name: 'U9' }, { id: 'g2', name: 'U11' }];
    fake.db.coach_groups = [{ user_id: 'u1', group_id: 'g1' }];
    fake.rpc.trainer_list = () => ({ groups: [], trainers });
    fake.rpc.trainer_names = () => ({ cards: [], unbound: [] });
    fake.rpc.trainer_save = () => 'ok';
    fake.rpc.trainer_link_user = () => null;
    fake.rpc.trainer_set_log_name = () => 'ok';
  });
  const open = async () => {
    render(<Coaches />);
    fireEvent.click(await screen.findByText('Марек Тренер'));
    await screen.findByText('Карточка тренера');
  };
  it('создает карточку с именем и выданными группами и связывает аккаунт', async () => {
    await open();
    expect(await screen.findByLabelText('Имя тренера')).toHaveValue('Марек Тренер');
    fireEvent.click(screen.getByRole('button', { name: 'Создать карточку' }));
    await waitFor(() => expect(fake.rpcCalls('trainer_link_user')).toHaveLength(1));
    const [saved] = fake.rpcCalls('trainer_save');
    expect(saved).toEqual({ p_trainer_id: expect.any(String), p_revision: 0, p_display_name: 'Марек Тренер', p_groups: ['g1'] });
    expect(fake.rpcCalls('trainer_link_user')).toEqual([{ p_trainer_id: saved.p_trainer_id, p_revision: 1, p_user_id: 'u1' }]);
    expect(fake.rpcCalls('trainer_set_log_name')).toHaveLength(0);
  });
  it('карточка уже связана: создавать нечего', async () => {
    trainers = [{ ...free, user_id: 'u1' }];
    await open();
    expect(await screen.findByText('Старая карточка')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Создать карточку' })).toBeNull();
  });
  it('карточку без аккаунта можно связать', async () => {
    trainers = [free];
    await open();
    fireEvent.change(await screen.findByLabelText('Карточка без аккаунта'), { target: { value: 't9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Связать карточку' }));
    await waitFor(() => expect(fake.rpcCalls('trainer_link_user')).toEqual([{ p_trainer_id: 't9', p_revision: 4, p_user_id: 'u1' }]));
    expect(fake.rpcCalls('trainer_save')).toHaveLength(0);
  });
  it('имя уже есть в расписании: сначала вопрос, затем имя связано', async () => {
    fake.rpc.trainer_names = () => ({ cards: [], unbound: [{ name: 'Марек Тренер', trainings: 0, matches: 0, slots: 2, last_on: null }] });
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Создать карточку' }));
    const d = await screen.findByRole('dialog', { name: 'Это тот же человек?' });
    expect(fake.rpcCalls('trainer_save')).toHaveLength(0);
    fireEvent.click(within(d).getByRole('button', { name: 'Да, связать' }));
    await waitFor(() => expect(fake.rpcCalls('trainer_set_log_name')).toEqual([{ p_trainer_id: expect.any(String), p_revision: 2, p_name: 'Марек Тренер' }]));
  });
  it('связь не удалась: понятная ошибка, повтор связывает ту же карточку', async () => {
    fake.rpc.trainer_link_user = () => ({ data: null, error: { message: 'boom' } });
    fake.rpc.trainer_save = a => { trainers = [{ ...free, id: a.p_trainer_id, revision: 1, display_name: a.p_display_name }]; return a.p_trainer_id; };
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Создать карточку' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Карточка создана, но аккаунт не связан');
    fake.rpc.trainer_link_user = () => null;
    fireEvent.click(await screen.findByRole('button', { name: 'Связать карточку' }));
    await waitFor(() => expect(fake.rpcCalls('trainer_link_user')).toHaveLength(2));
    const id = fake.rpcCalls('trainer_save')[0].p_trainer_id;
    expect(fake.rpcCalls('trainer_link_user')[1]).toEqual({ p_trainer_id: id, p_revision: 1, p_user_id: 'u1' });
    expect(fake.rpcCalls('trainer_save')).toHaveLength(1);
  });
  it('реестр: аккаунт выбирается из списка, связанный в нем не показан', async () => {
    trainers = [free, { ...free, id: 't2', display_name: 'Другой', user_id: 'u2' }];
    fake.db.users = [
      { id: 'u1', telegram_id: 5002, display_name: 'Марек Тренер', chosen_role: 'coach', is_admin: false },
      { id: 'u2', telegram_id: 5009, display_name: 'Уже связан', chosen_role: 'coach', is_admin: false },
      { id: 'u3', telegram_id: 5010, display_name: 'Анна Мама', chosen_role: 'parent', is_admin: false },
      { id: 'u4', telegram_id: 5001, display_name: 'Ян Владелец', chosen_role: null, is_admin: true },
    ];
    fake.rpc.trainer_account = a => ({ id: 'u1', name: 'Марек Тренер', telegram: a.p_telegram });
    render(<TrainerRegistry />);
    fireEvent.click(await screen.findByText('Старая карточка'));
    const list = await screen.findByLabelText('Аккаунт из клуба');
    expect(within(list).getAllByRole('option').map(o => o.textContent)).toEqual(['Выберите аккаунт', 'Марек Тренер', 'Ян Владелец']);
    fireEvent.change(list, { target: { value: '5002' } });
    fireEvent.click(screen.getByRole('button', { name: 'Привязать' }));
    await screen.findByRole('dialog');
    expect(fake.rpcCalls('trainer_account')).toEqual([{ p_telegram: '5002' }]);
  });
});

describe('НК6: запас внизу страницы при поиске', () => {
  const has = () => document.documentElement.classList.contains('ks-kbd');
  it('не убирается во время нажатия, убирается после', () => {
    vi.useFakeTimers();
    try {
      render(<SearchInput value="" onChange={() => {}} placeholder="p" label="Поиск" />);
      const i = screen.getByLabelText('Поиск');
      fireEvent.focus(i);
      expect(has()).toBe(true);
      fireEvent.pointerDown(document.body); // мышь держат дольше обычного
      fireEvent.blur(i);
      act(() => { vi.advanceTimersByTime(3000); });
      expect(has()).toBe(true);
      fireEvent.pointerUp(document.body);
      expect(has()).toBe(true); // click приходит после pointerup
      act(() => { vi.advanceTimersByTime(1000); });
      expect(has()).toBe(false);
    } finally { vi.useRealTimers(); }
  });
  it('касание: pointerup раньше blur; повторный фокус оставляет запас', () => {
    vi.useFakeTimers();
    try {
      render(<SearchInput value="" onChange={() => {}} placeholder="p" label="Поиск" />);
      const i = screen.getByLabelText('Поиск');
      fireEvent.focus(i);
      fireEvent.pointerDown(document.body);
      fireEvent.pointerUp(document.body);
      fireEvent.blur(i);
      expect(has()).toBe(true);
      fireEvent.focus(i);
      act(() => { vi.advanceTimersByTime(3000); });
      expect(has()).toBe(true);
      fireEvent.blur(i);
      act(() => { vi.advanceTimersByTime(1000); });
      expect(has()).toBe(false);
    } finally { vi.useRealTimers(); }
  });
});

describe('НК7: уход после сохранения матча', () => {
  const groups = [{ id: 'g1', name: 'U9' }];
  it('после сохранения правок нет, новая правка снова предупреждает', async () => {
    fake.db.players = ['a', 'b', 'c'].map(x => ({ id: x, full_name: `Игрок ${x}`, group_id: 'g1', status: 'active' }));
    fake.db.groups = [{ id: 'g1', name: 'U9', club_id: 'c1' }];
    fake.db.points_rule_versions = [];
    // как база: в составе все, порядок свой, у строк другой порядок полей
    fake.rpc.save_match = (a: { roster: { player_id: string; played: boolean; goals: number; best: boolean; performance_rating: number | null }[] }) => {
      fake.db.match_players = [...a.roster].reverse().map(r => ({ match_id: 'm-new', ...r }));
      return 'm-new';
    };
    fake.rpc.match_fees_sync_played = () => 0;
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('+ Матч'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(within(screen.getByLabelText('Добавить матч')).getByText('U9'));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Игрок b' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Игрок a' }));
    expect(dirtyGuard.isDirty()).toBe(true);
    fireEvent.click(screen.getByText('Сохранить матч'));
    await screen.findByText(/Матч сохранен/);
    await act(async () => { await new Promise(r => setTimeout(r, 60)); }); // состав перечитан
    expect(dirtyGuard.isDirty()).toBe(false);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Игрок a' }));
    expect(dirtyGuard.isDirty()).toBe(true);
  });
});

describe('НК8: мелочи', () => {
  it('«Должники» не называют старое имя приложения', async () => {
    fake.db.clubs = [{ id: 'c1' }];
    render(<Debtors />);
    expect(await screen.findByText(/проверьте скидки, суммы и этот список должников/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Coach App');
  });
  it('настройки: группы и время сводки Kickstart другой клуб не видит', () => {
    const read = () => { const o = settingDef('groups.order')!, d = settingDef('equipment.digest')!; return `${o.emptyLabel} ${o.hint} ${d.hint}`; };
    expect(read()).toMatch(/Ortachala, Isani.*09:00 по Тбилиси/);
    seedClubProfile(B);
    vi.useFakeTimers({ now: new Date('2026-12-24T10:00:00Z') });
    try {
      setClubZone('Europe/Warsaw');
      expect(read()).not.toMatch(/Ortachala|Isani|Тбилиси/);
      expect(read()).toContain('06:00 (Варшава)');
    } finally { setClubZone('Asia/Tbilisi'); vi.useRealTimers(); }
  });
  it('привязка ребенка: другой клуб не требует латиницу', () => {
    seedClubProfile(B);
    render(<Link />);
    expect(document.body.textContent).not.toMatch(/латиниц/);
    expect(screen.queryByPlaceholderText('Ivanov Max')).toBeNull();
    expect(screen.getByText(/как в списке клуба/)).toBeInTheDocument();
  });
  it('реквизиты: «еще не опубликованы» исчезает после сохранения', async () => {
    seedClubProfile(B);
    fake.db.payment_info = [];
    fake.rpc.payment_info_save = () => null;
    render(<PaymentInfoEditor />);
    await screen.findByText(/Реквизиты еще не опубликованы/);
    document.querySelectorAll('input').forEach(i => fireEvent.change(i, { target: { value: 'x' } }));
    document.querySelectorAll('textarea').forEach(i => fireEvent.change(i, { target: { value: 'y' } }));
    fireEvent.click(screen.getByText('Сохранить'));
    await screen.findByText(/Сохранено/);
    expect(screen.queryByText(/Реквизиты еще не опубликованы/)).toBeNull();
  });
  const names = (head: string, name: string) => { const d = detect(parseText(`${head}\tГруппа\n${name}\t`)); return buildRows(d.rows, d.fields, [], {}, d.titles)[0].row; };
  it('загрузка: порядок в заголовке раскладывает имя', () => {
    expect(names('Фамилия и имя', 'Новак Адам')).toEqual({ n: 2, last: 'Новак', first: 'Адам' });
    expect(names('Имя и фамилия', 'Адам Новак')).toEqual({ n: 2, last: 'Новак', first: 'Адам' });
    expect(names('ФИО', 'Новак Адам')).toEqual({ n: 2, name: 'Новак Адам' });
    expect(names('Имя и фамилия', 'Адам Ян Новак')).toEqual({ n: 2, name: 'Адам Ян Новак' });
  });
});
