// «Выгрузка данных» (0447). Условия: docs/CLUB_IMPORT_EXPORT_ACCEPTANCE.md, В1, В7, В8, В10, О3.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetOwnerAccess } from '../lib/ownerAccess';
import { NavProvider, NavRoot } from '../nav';
import { fake } from '../test/fakeSupabase';
import ClubExport from './ClubExport';
import More from './More';

const URL_OK = 'https://x.test/file.xlsx?token=t';
const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const confirm = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Подготовить файл' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Подготовить' }));
};
beforeEach(() => resetOwnerAccess());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); delete (window as { Telegram?: unknown }).Telegram; });

describe('«Выгрузка данных»', () => {
  it('В8: без подтверждения запроса нет', async () => {
    const f = answer(200, { url: URL_OK, expires_in: 60 }); vi.stubGlobal('fetch', f);
    render(<ClubExport />);
    fireEvent.click(screen.getByRole('button', { name: 'Подготовить файл' }));
    const d = await screen.findByRole('dialog');
    expect(d).toHaveTextContent('личные данные детей');
    fireEvent.click(within(d).getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(f).not.toHaveBeenCalled();
  });

  it('вне Telegram: ссылка в новой вкладке, через минуту пропадает', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.stubGlobal('fetch', answer(200, { url: URL_OK, expires_in: 60 }));
    render(<ClubExport />);
    await confirm();
    const a = await screen.findByRole('link', { name: 'Скачать файл' });
    expect(a).toHaveAttribute('href', URL_OK);
    expect(a).toHaveAttribute('target', '_blank');
    expect(a).not.toHaveAttribute('download');
    act(() => { vi.advanceTimersByTime(56_000); });
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(/Время ссылки истекло/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Подготовить файл' })).toBeEnabled();
  });

  it('В7: в Telegram файл открывает openLink по нажатию, окно приложения не уводится', async () => {
    const openLink = vi.fn();
    (window as { Telegram?: unknown }).Telegram = { WebApp: { initData: 'x', openLink } };
    vi.stubGlobal('fetch', answer(200, { url: URL_OK, expires_in: 60 }));
    render(<ClubExport />);
    await confirm();
    const b = await screen.findByRole('button', { name: 'Скачать файл' });
    expect(openLink).not.toHaveBeenCalled();
    fireEvent.click(b);
    expect(openLink).toHaveBeenCalledWith(URL_OK);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it.each([
    [403, { error: 'forbidden' }, /только владельцу/], [429, { error: 'too_many' }, /не больше 5 выгрузок/], [503, { error: 'not_installed' }, /еще не установлена/],
    [404, { code: 'NOT_FOUND' }, /еще не установлена/], [502, { error: 'incomplete' }, /файл не создан/], [500, { error: 'internal' }, /Не удалось подготовить/], [200, {}, /Не удалось подготовить/],
  ])('отказ %i понятен, ссылки нет, можно повторить', async (status, body, text) => {
    vi.stubGlobal('fetch', answer(status, body));
    render(<ClubExport />);
    await confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.queryByText('Скачать файл')).toBeNull();
    expect(screen.getByRole('button', { name: 'Подготовить файл' })).toBeEnabled();
  });

  it('обрыв связи', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    render(<ClubExport />);
    await confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent('Нет связи');
  });

  it('В1: пункт в «Еще» только у владельца', async () => {
    fake.rpc.owner_me = () => ({ is_owner: true, club_ids: ['11111111-1111-4111-8111-111111111111'] });
    const view = render(<NavProvider initial="more"><NavRoot root="more"><More groups={[]} bar={[]} previewClubId="11111111-1111-4111-8111-111111111111" onMenuChanged={() => {}} /></NavRoot></NavProvider>);
    fireEvent.click(await screen.findByText('Выгрузка данных'));
    expect(await screen.findByRole('button', { name: 'Подготовить файл' })).toBeInTheDocument();
    view.unmount(); resetOwnerAccess(); sessionStorage.clear(); localStorage.clear();
    fake.rpc.owner_me = () => ({ is_owner: false });
    render(<NavProvider initial="more"><NavRoot root="more"><More groups={[]} bar={[]} previewClubId="11111111-1111-4111-8111-111111111111" onMenuChanged={() => {}} /></NavRoot></NavProvider>);
    await waitFor(() => expect(fake.rpcCalls('owner_me').length).toBeGreaterThan(1));
    expect(screen.queryByText('Выгрузка данных')).toBeNull();
  });
});
