import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { KICKSTART_ROW } from '../test/clubProfileFixture';
import { clubProfileAuthEvent, parseClubProfile, resetClubProfileCache, tmeHandle, useClubProfile } from './clubProfile';

// Условия приемки: docs/CLUB_PASSPORT_ACCEPTANCE.md, Э1–Э2.
function Probe() {
  const s = useClubProfile();
  return (
    <div>
      <span data-testid="st">{s.status}</span>
      {s.status === 'ready' && <span data-testid="title">{s.profile.title}</span>}
      <button type="button" onClick={s.retry}>retry</button>
    </div>
  );
}

describe('#1236 паспорт клуба: общий источник', () => {
  it('Э1: загрузка → паспорт', async () => {
    resetClubProfileCache();
    fake.rpc.club_profile = () => [KICKSTART_ROW];
    render(<Probe />);
    expect(screen.getByTestId('st')).toHaveTextContent('loading');
    await waitFor(() => expect(screen.getByTestId('title')).toHaveTextContent('FC KickStart Tbilisi'));
    expect(fake.rpcCalls('club_profile')).toHaveLength(1);
  });

  it('Э1: пустой ответ — empty, не ошибка', async () => {
    resetClubProfileCache();
    fake.rpc.club_profile = () => [];
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('st')).toHaveTextContent('empty'));
  });

  it('Э1: ошибка базы не выдается за пустой паспорт; повтор загружает заново', async () => {
    resetClubProfileCache();
    fake.rpc.club_profile = () => ({ error: { message: 'boom' } });
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('st')).toHaveTextContent('error'));
    fake.rpc.club_profile = () => [KICKSTART_ROW];
    act(() => screen.getByRole('button', { name: 'retry' }).click());
    await waitFor(() => expect(screen.getByTestId('st')).toHaveTextContent('ready'));
    expect(fake.rpcCalls('club_profile')).toHaveLength(2);
  });

  it('Э1: сбой сети — error', async () => {
    resetClubProfileCache();
    fake.rpc.club_profile = () => Promise.reject(new Error('offline'));
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('st')).toHaveTextContent('error'));
  });

  it('Э1: строка без названия — error, а не чужие значения', async () => {
    resetClubProfileCache();
    fake.rpc.club_profile = () => [{ ...KICKSTART_ROW, title: '' }];
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('st')).toHaveTextContent('error'));
  });

  it('Э2: второй экран берет запомненный паспорт без запроса и мигания', async () => {
    resetClubProfileCache();
    fake.rpc.club_profile = () => [KICKSTART_ROW];
    const first = render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('st')).toHaveTextContent('ready'));
    first.unmount();
    render(<Probe />);
    expect(screen.getByTestId('st')).toHaveTextContent('ready');
    expect(fake.rpcCalls('club_profile')).toHaveLength(1);
  });

  it('Э2: смена пользователя: паспорта A нет ни в одном кадре, поздний ответ A не принимается', async () => {
    resetClubProfileCache();
    let releaseA!: (v: unknown) => void;
    fake.rpc.club_profile = () => new Promise(ok => { releaseA = ok; });
    clubProfileAuthEvent('SIGNED_IN', { user: { id: 'a' } });
    render(<Probe />);
    expect(screen.getByTestId('st')).toHaveTextContent('loading');
    await waitFor(() => expect(fake.rpcCalls('club_profile')).toHaveLength(1));
    fake.rpc.club_profile = () => [{ ...KICKSTART_ROW, club_id: 'b', title: 'Клуб B' }];
    act(() => clubProfileAuthEvent('SIGNED_IN', { user: { id: 'b' } }));
    await waitFor(() => expect(screen.getByTestId('title')).toHaveTextContent('Клуб B'));
    await act(async () => { releaseA([{ ...KICKSTART_ROW, title: 'Клуб A' }]); });
    expect(screen.getByTestId('title')).toHaveTextContent('Клуб B');
  });

  it('Э2: выход сбрасывает паспорт', async () => {
    resetClubProfileCache();
    fake.rpc.club_profile = () => [KICKSTART_ROW];
    clubProfileAuthEvent('SIGNED_IN', { user: { id: 'a' } });
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('st')).toHaveTextContent('ready'));
    act(() => clubProfileAuthEvent('SIGNED_OUT', null));
    expect(screen.getByTestId('st')).toHaveTextContent('loading');
    expect(screen.queryByTestId('title')).toBeNull();
  });

  it('разбор: небезопасные ссылки отбрасываются, филиал без названия пропускается', () => {
    const p = parseClubProfile({ ...KICKSTART_ROW, channel_url: 'javascript:alert(1)', admin_chat_url: 'http://t.me/x',
      branches: [{ name: ' Север ', map: 'data:text/html,x' }, { name: '' }, null] });
    expect(p).toMatchObject({ channelUrl: null, adminChatUrl: null, branches: [{ name: 'Север', map: null }] });
  });

  it('подпись контакта: @имя только для t.me', () => {
    expect(tmeHandle('https://t.me/coach_siordia')).toBe('@coach_siordia');
    expect(tmeHandle('https://example.com/x')).toBeNull();
    expect(tmeHandle(null)).toBeNull();
  });
});

describe('#1236 тихое перечитывание (1б)', () => {
  it('сбой перечитывания не стирает показанный паспорт', async () => {
    const { reloadClubProfile } = await import('./clubProfile');
    fake.rpc.club_profile = () => ({ error: { message: 'boom' } });
    render(<Probe />);
    expect(screen.getByTestId('title')).toHaveTextContent('FC KickStart Tbilisi');
    await act(async () => { await reloadClubProfile(); });
    expect(screen.getByTestId('st')).toHaveTextContent('ready');
    expect(fake.rpcCalls('club_profile')).toHaveLength(1);
  });
});
