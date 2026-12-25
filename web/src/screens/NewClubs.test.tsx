// «Новые клубы» (0446). Условия: docs/CLUB_SELF_CREATE_ACCEPTANCE.md.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { resetClubProfileCache } from '../lib/clubProfile';
import { resetOwnerAccess } from '../lib/ownerAccess';
import { NavProvider, NavRoot } from '../nav';
import More from './More';
import NewClubs, { type ClubInvite } from './NewClubs';

const inv = (x: Partial<ClubInvite>): ClubInvite => ({ id: 'i1', note: 'Иван', created_at: '2026-12-23T10:00:00Z', expires_at: '2027-01-06T10:00:00Z', used_at: null, club: null, state: 'active', ...x });
const TOKEN = 'a'.repeat(32);
const LINK = `https://t.me/myfcapp_bot?startapp=new_${TOKEN}`;
beforeEach(() => {
  resetOwnerAccess();
  resetClubProfileCache();
  fake.rpc.club_invite_list = () => [inv({}), inv({ id: 'i2', note: null, state: 'used', used_at: '2026-12-24T10:00:00Z', club: 'Клуб Мечта' }), inv({ id: 'i3', state: 'expired' })];
  fake.rpc.club_invite_create = () => ({ id: 'i9', token: TOKEN });
  fake.rpc.club_invite_revoke = () => null;
});

describe('«Новые клубы»', () => {
  it('П2: ссылка в общий бот показывается и копируется', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    render(<NewClubs />);
    fireEvent.change(await screen.findByLabelText('Для кого ссылка'), { target: { value: ' Петр ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
    expect(await screen.findByText(LINK)).toBeInTheDocument();
    expect(fake.rpcCalls('club_invite_create')).toEqual([{ p_note: 'Петр' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(LINK);
    vi.unstubAllGlobals();
  });

  it('П4: состояния; отозвать можно только ждущую', async () => {
    render(<NewClubs />);
    expect(await screen.findByText('Клуб Мечта · 24.12.2026')).toBeInTheDocument();
    expect(screen.getByText('Действует до 06.01.2027')).toBeInTheDocument();
    expect(screen.getByText('Срок вышел')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Отозвать/ })).toHaveLength(1);
  });

  it('П3: отзыв после подтверждения; только что созданная ссылка другого человека остается', async () => {
    render(<NewClubs />);
    fireEvent.click(await screen.findByRole('button', { name: 'Создать ссылку' }));
    await screen.findByText(LINK);
    fireEvent.click(screen.getByRole('button', { name: 'Отозвать ссылку: Иван' }));
    expect(fake.rpcCalls('club_invite_revoke')).toEqual([]);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отозвать' }));
    await waitFor(() => expect(fake.rpcCalls('club_invite_revoke')).toEqual([{ p_id: 'i1' }]));
    expect(screen.getByText(LINK)).toBeInTheDocument();
  });

  const replace = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Новая ссылка: Иван' }));
    expect(fake.rpcCalls('club_invite_revoke')).toEqual([]);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Сделать новую' }));
  };

  it('П6: новая ссылка отзывает прежнюю, видна в карточке и копируется сама', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    const order: string[] = [];
    fake.rpc.club_invite_revoke = () => { order.push('revoke'); return null; };
    fake.rpc.club_invite_create = () => { order.push('create'); return { id: 'i9', token: TOKEN }; };
    fake.rpc.club_invite_list = () => (order.length ? [inv({ id: 'i9' }), inv({ state: 'revoked' })] : [inv({})]);
    render(<NewClubs />);
    await replace();
    const box = await screen.findByText(LINK);
    expect(within(box.closest('article')!).getByText('Ждет')).toBeInTheDocument();
    expect(order).toEqual(['revoke', 'create']);
    expect(fake.rpcCalls('club_invite_create')).toEqual([{ p_note: 'Иван' }]);
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(LINK);
    vi.unstubAllGlobals();
  });

  it('П6: телефон не дал скопировать сам, ошибки нет, остается кнопка', async () => {
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: async () => { throw new Error('NotAllowed'); } } }));
    render(<NewClubs />);
    await replace();
    await screen.findByText(LINK);
    expect(screen.getByRole('button', { name: 'Скопировать' })).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('П6: по прежней ссылке клуб уже создан, новая не создается', async () => {
    fake.rpc.club_invite_revoke = () => { throw new Error('invite used'); };
    render(<NewClubs />);
    await replace();
    expect(await screen.findByRole('alert')).toHaveTextContent('клуб уже создан');
    expect(fake.rpcCalls('club_invite_create')).toEqual([]);
  });

  it('П6: прежняя отозвана, новая не создалась: сказано прямо, пометка в поле', async () => {
    fake.rpc.club_invite_create = () => { throw new Error('boom'); };
    render(<NewClubs />);
    await replace();
    expect(await screen.findByRole('alert')).toHaveTextContent('Прежняя ссылка отозвана, а новая не создалась.');
    expect(screen.getByLabelText('Для кого ссылка')).toHaveValue('Иван');
  });

  it('0450 П3: в разделе «Владелец» пункта нет и у владельца Kickstart', async () => {
    fake.rpc.owner_me = () => ({ is_owner: true });
    fake.rpc.club_profile = () => [{ club_id: 'c', title: 'Клуб', bot_username: 'kicksapp', branches: [] }];
    render(<NavProvider initial="more"><NavRoot root="more"><More groups={[]} bar={[]} onMenuChanged={() => undefined} /></NavRoot></NavProvider>);
    await screen.findByText('Администраторы и касса филиалов');
    expect(screen.queryByText('Новые клубы')).toBeNull();
  });
});
