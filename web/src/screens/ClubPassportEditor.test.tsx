import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { KICKSTART_PROFILE, KICKSTART_ROW } from '../test/clubProfileFixture';
import { resetClubProfileCache, seedClubProfile } from '../lib/clubProfile';
import { dirtyGuard } from '../nav';
import ClubPassportEditor from './ClubPassportEditor';

// Условия приемки: docs/CLUB_PASSPORT_ACCEPTANCE.md, Б5–Б8 (#1236 этап 1б).
const box = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
const type = (name: string, value: string) => fireEvent.change(box(name), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Сохранить паспорт' }));
const branchNames = () => screen.getAllByRole('textbox', { name: /^Филиал \d+: название$/ }).map(i => (i as HTMLInputElement).value);

describe('#1236 редактор паспорта клуба', () => {
  it('Б5: паспорт Kickstart в полях; сохранение отправляет все поля и перечитывает паспорт', async () => {
    fake.rpc.club_profile_save = () => null;
    fake.rpc.club_profile = () => [{ ...KICKSTART_ROW, title: 'FC KickStart Georgia' }];
    render(<ClubPassportEditor clubId="club-kickstart" />);
    expect(box('Название')).toHaveValue('FC KickStart Tbilisi');
    expect(box('Короткое название')).toHaveValue('FC KickStart');
    expect(box('Канал клуба')).toHaveValue('https://t.me/fc_kickstart_tbs');
    expect(box('Чат администратора')).toHaveValue('https://t.me/fc_kickstart_tbs_admin');
    expect(box('Контакт по рассрочке')).toHaveValue('https://t.me/coach_siordia');
    expect(box('Бот Telegram')).toHaveValue('kicksapp');
    expect(screen.getByText('Часовой пояс: Тбилиси (UTC+4)')).toBeInTheDocument();
    expect(branchNames()).toEqual(['Red Garden', 'Ortachala', 'Isani']);
    type('Название', 'FC KickStart Georgia');
    expect(dirtyGuard.isDirty()).toBe(true);
    save();
    expect(await screen.findByText('Сохранено.')).toBeInTheDocument();
    expect(fake.rpcCalls('club_profile_save')).toEqual([{
      expected_club: 'club-kickstart',
      p: {
        title: 'FC KickStart Georgia', short_title: 'FC KickStart', logo_url: '/img/club-logo.jpg',
        channel_url: 'https://t.me/fc_kickstart_tbs', admin_chat_url: 'https://t.me/fc_kickstart_tbs_admin', installment_chat_url: 'https://t.me/coach_siordia',
        bot_username: 'kicksapp', invite_code: null, branches: KICKSTART_PROFILE.branches,
      },
    }]);
    await waitFor(() => expect(fake.rpcCalls('club_profile')).toHaveLength(1));
    await waitFor(() => expect(dirtyGuard.isDirty()).toBe(false));
  });

  it('Б5: пустой паспорт новой установки: пустая форма, сохранение создает паспорт', async () => {
    seedClubProfile(null);
    fake.rpc.club_profile_save = () => null;
    fake.rpc.club_profile = () => [{ ...KICKSTART_ROW, club_id: 'club-b', title: 'Академия Б', short_title: null, logo_url: null, branches: [{ name: 'Центр', map: null }] }];
    render(<ClubPassportEditor clubId="club-b" />);
    expect(box('Название')).toHaveValue('');
    expect(screen.queryAllByRole('textbox', { name: /^Филиал/ })).toHaveLength(0);
    type('Название', 'Академия Б');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить филиал' }));
    type('Филиал 1: название', 'Центр');
    save();
    await screen.findByText('Сохранено.');
    expect(fake.rpcCalls('club_profile_save')[0]).toEqual({
      expected_club: 'club-b',
      p: { title: 'Академия Б', short_title: null, logo_url: null, channel_url: null, admin_chat_url: null, installment_chat_url: null, bot_username: null, invite_code: null, branches: [{ name: 'Центр', map: null }] },
    });
  });

  it('Д8: имя бота: «@» убирается, неверное имя не отправляется', async () => {
    seedClubProfile({ ...KICKSTART_PROFILE, botUsername: null });
    fake.rpc.club_profile_save = () => null;
    fake.rpc.club_profile = () => [{ ...KICKSTART_ROW, bot_username: 'club_b_bot' }];
    render(<ClubPassportEditor clubId="club-kickstart" />);
    expect(box('Бот Telegram')).toHaveValue('');
    type('Бот Telegram', 'https://t.me/club_b_bot');
    save();
    expect(await screen.findByText('Имя бота: латиница, цифры и «_», от 4 до 32 знаков, без ссылки.')).toBeInTheDocument();
    expect(fake.rpcCalls('club_profile_save')).toHaveLength(0);
    type('Бот Telegram', ' @club_b_bot ');
    save();
    await screen.findByText('Сохранено.');
    expect((fake.rpcCalls('club_profile_save')[0] as { p: { bot_username: string } }).p.bot_username).toBe('club_b_bot');
  });

  it('Э3: код приглашения: строчные буквы, неверный не отправляется, ссылка t.me/<бот>?startapp=club_<код> для копирования', async () => {
    seedClubProfile({ ...KICKSTART_PROFILE, botUsername: 'clubs_bot', inviteCode: null });
    fake.rpc.club_profile_save = () => null;
    fake.rpc.club_profile = () => [{ ...KICKSTART_ROW, bot_username: 'clubs_bot', invite_code: 'academy-b' }];
    render(<ClubPassportEditor clubId="club-kickstart" />);
    expect(box('Код приглашения')).toHaveValue('');
    expect(screen.queryByText(/startapp=club_/)).toBeNull();
    type('Код приглашения', 'Академия!');
    save();
    expect(await screen.findByText('Код приглашения: латинские буквы, цифры и «-», от 3 до 40 знаков.')).toBeInTheDocument();
    expect(fake.rpcCalls('club_profile_save')).toHaveLength(0);
    type('Код приглашения', ' Academy-B ');
    save();
    await screen.findByText('Сохранено.');
    expect((fake.rpcCalls('club_profile_save')[0] as { p: { invite_code: string } }).p.invite_code).toBe('academy-b');
    expect(await screen.findByText('https://t.me/clubs_bot?startapp=club_academy-b')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Скопировать ссылку-приглашение' })).toBeInTheDocument();
  });

  it('Э3: код занят другим клубом (23505): понятное сообщение, введенное остается', async () => {
    seedClubProfile({ ...KICKSTART_PROFILE, botUsername: 'clubs_bot', inviteCode: null });
    fake.rpc.club_profile_save = () => ({ error: { code: '23505', message: 'duplicate key' } });
    render(<ClubPassportEditor clubId="club-kickstart" />);
    type('Код приглашения', 'taken');
    save();
    expect(await screen.findByText('Этот код приглашения уже занят другим клубом.')).toBeInTheDocument();
    expect(box('Код приглашения')).toHaveValue('taken');
  });

  it('Э3: без бота ссылки-приглашения нет, даже при сохраненном коде', () => {
    seedClubProfile({ ...KICKSTART_PROFILE, botUsername: null, inviteCode: 'academy-b' });
    render(<ClubPassportEditor clubId="club-kickstart" />);
    expect(box('Код приглашения')).toHaveValue('academy-b');
    expect(screen.queryByText(/startapp=club_/)).toBeNull();
  });

  it('Б6: без названия, со ссылкой не https и с безымянным филиалом запрос не уходит', () => {
    seedClubProfile(null);
    render(<ClubPassportEditor clubId="club-b" />);
    save();
    expect(screen.getByText('Укажите название клуба.')).toBeInTheDocument();
    type('Название', 'Академия Б');
    type('Канал клуба', 'http://t.me/b');
    save();
    expect(screen.getByText('Ссылка должна начинаться с https://')).toBeInTheDocument();
    type('Канал клуба', '');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить филиал' }));
    save();
    expect(screen.getByText('У филиала нужно название.')).toBeInTheDocument();
    expect(fake.rpcCalls('club_profile_save')).toHaveLength(0);
  });

  it('Б5: филиалы: поднять, опустить, удалить; не больше 20', () => {
    render(<ClubPassportEditor clubId="club-kickstart" />);
    fireEvent.click(screen.getByRole('button', { name: 'Isani: выше' }));
    expect(branchNames()).toEqual(['Red Garden', 'Isani', 'Ortachala']);
    fireEvent.click(screen.getByRole('button', { name: 'Red Garden: ниже' }));
    expect(branchNames()).toEqual(['Isani', 'Red Garden', 'Ortachala']);
    fireEvent.click(screen.getByRole('button', { name: 'Red Garden: удалить' }));
    expect(branchNames()).toEqual(['Isani', 'Ortachala']);
    for (let i = 0; i < 18; i++) fireEvent.click(screen.getByRole('button', { name: 'Добавить филиал' }));
    expect(screen.getAllByRole('textbox', { name: /^Филиал \d+: название$/ })).toHaveLength(20);
    expect(screen.getByRole('button', { name: 'Добавить филиал' })).toBeDisabled();
  });

  it('Б6: ответ сервера 22023 и 42501: понятное сообщение, введенное остается', async () => {
    fake.rpc.club_profile_save = () => ({ error: { code: '22023', message: 'bad branches' } });
    render(<ClubPassportEditor clubId="club-kickstart" />);
    type('Название', 'Новое имя');
    save();
    expect(await screen.findByText('Сервер не принял данные: проверьте поля.')).toBeInTheDocument();
    expect(box('Название')).toHaveValue('Новое имя');
    fake.rpc.club_profile_save = () => ({ error: { code: '42501', message: 'forbidden' } });
    save();
    expect(await screen.findByText('Нет прав менять паспорт этого клуба.')).toBeInTheDocument();
    expect(dirtyGuard.isDirty()).toBe(true);
  });

  it('этап 4, Б3: клубов несколько, имя бота менять нельзя: понятное сообщение', async () => {
    fake.rpc.club_profile_save = () => ({ error: { code: '42501', message: 'bot_username locked' } });
    render(<ClubPassportEditor clubId="club-kickstart" />);
    type('Бот Telegram', 'other_bot');
    save();
    expect(await screen.findByText(/^Бот клуба меняет только владелец приложения/)).toBeInTheDocument();
  });

  it('Б7: пока идет сохранение, кнопка недоступна (одна отправка)', async () => {
    let release!: (v: unknown) => void;
    fake.rpc.club_profile_save = () => new Promise(ok => { release = ok; });
    render(<ClubPassportEditor clubId="club-kickstart" />);
    type('Название', 'X');
    save();
    expect(screen.getByRole('button', { name: 'Сохранить паспорт' })).toBeDisabled();
    save();
    await waitFor(() => expect(fake.rpcCalls('club_profile_save')).toHaveLength(1));
    release(null);
    expect(await screen.findByText('Сохранено.')).toBeInTheDocument();
    expect(fake.rpcCalls('club_profile_save')).toHaveLength(1);
  });

  it('Б8: ошибка загрузки: сообщение и «Повторить», формы нет', async () => {
    resetClubProfileCache();
    fake.rpc.club_profile = () => ({ error: { message: 'boom' } });
    render(<ClubPassportEditor clubId="club-kickstart" />);
    const alert = await screen.findByText('Не удалось загрузить паспорт клуба.');
    expect(screen.queryByRole('textbox', { name: 'Название' })).toBeNull();
    fake.rpc.club_profile = () => [KICKSTART_ROW];
    fireEvent.click(within(alert.parentElement as HTMLElement).getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('textbox', { name: 'Название' })).toHaveValue('FC KickStart Tbilisi');
  });
});
