import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { CampApplications, CampGuestIntake } from './CampSelfSignup';

// Прием гостевых заявок в настройках сбора (#1223, docs/acceptance/camp-guest-web-ui.md, Э8–Э10)
const camp = { id: 'c1', club_id: 'club1', name: 'Летний лагерь', capacity: 20, slug: 'leto-2027' };
const S = { open: false, can_change: true, blockers: [] as string[], accepting: false, waiting: 0 };
const show = () => render(<CampGuestIntake camp={camp} />);

describe('прием гостевых заявок', () => {
  it('закрыт по умолчанию, открытие только после подтверждения; показан адрес страницы', async () => {
    fake.rpc.camp_guest_intake_get = () => S;
    fake.rpc.camp_guest_intake_set = a => ({ ...S, open: a.p_open, accepting: a.p_open });
    show();
    expect(await screen.findByText('Закрыт')).toBeInTheDocument();
    expect(screen.queryByText(/\/camp\/leto-2027/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Открыть прием' }));
    const sheet = await screen.findByRole('dialog');
    expect(fake.rpcCalls('camp_guest_intake_set')).toEqual([]);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Открыть прием' }));
    expect(await screen.findByText('Открыт')).toBeInTheDocument();
    expect(fake.rpcCalls('camp_guest_intake_set')).toEqual([{ p_camp: 'c1', p_open: true }]);
    expect(screen.getByText(`${window.location.origin}/camp/leto-2027`)).toBeInTheDocument();
  });
  it('закрытие предупреждает, сколько заявок ждут подтверждения', async () => {
    fake.rpc.camp_guest_intake_get = () => ({ ...S, open: true, accepting: true, waiting: 3 });
    fake.rpc.camp_guest_intake_set = () => S;
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Закрыть прием' }));
    const sheet = await screen.findByRole('dialog');
    expect(sheet).toHaveTextContent('Ждут подтверждения в боте');
    expect(sheet).toHaveTextContent('3');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Закрыть прием' }));
    expect(await screen.findByText('Закрыт')).toBeInTheDocument();
    expect(fake.rpcCalls('camp_guest_intake_set')).toEqual([{ p_camp: 'c1', p_open: false }]);
  });
  it('администратор без права владельца видит состояние, кнопка неактивна', async () => {
    fake.rpc.camp_guest_intake_get = () => ({ ...S, can_change: false });
    show();
    expect(await screen.findByText('Включает владелец')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Открыть прием' })).toBeDisabled();
  });
  it('причины, которые мешают, названы; открыть нельзя, закрыть можно', async () => {
    fake.rpc.camp_guest_intake_get = () => ({ ...S, blockers: ['no_link', 'no_tariff', 'new_reason'] });
    const { unmount } = show();
    expect(await screen.findByText('Мешает приему: не указан адрес публичной ссылки, нет действующего тарифа, настройки сбора.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Открыть прием' })).toBeDisabled();
    unmount();
    fake.rpc.camp_guest_intake_get = () => ({ ...S, open: true, blockers: ['deadline_passed'] });
    show();
    expect(await screen.findByText('Приостановлен')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Закрыть прием' })).toBeEnabled();
  });
  it('нет прав или функции: блока нет', async () => {
    for (const code of ['42501', 'PGRST202']) {
      fake.rpc.camp_guest_intake_get = () => ({ error: { code, message: 'forbidden' } });
      const { unmount } = show();
      await waitFor(() => expect(screen.queryByTestId('guest-intake')).toBeNull());
      unmount();
    }
  });
  it('сбой загрузки не выглядит как «закрыт»; «Повторить» загружает', async () => {
    fake.rpc.camp_guest_intake_get = () => ({ error: { message: 'offline' } });
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить состояние приема.');
    expect(screen.queryByText('Закрыт')).toBeNull();
    fake.rpc.camp_guest_intake_get = () => S;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Закрыт')).toBeInTheDocument();
  });
  it('отказ сервера: понятный текст и состояние из базы заново', async () => {
    fake.rpc.camp_guest_intake_get = () => S;
    fake.rpc.camp_guest_intake_set = () => ({ error: { code: '22023', message: 'intake blocked' } });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Открыть прием' }));
    fake.rpc.camp_guest_intake_get = () => ({ ...S, blockers: ['started'] });
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Открыть прием' }));
    expect(await screen.findByText('Прием пока нельзя открыть: проверьте, что мешает.')).toBeInTheDocument();
    expect(screen.getByText('Мешает приему: сбор уже начался.')).toBeInTheDocument();
  });
});

it('Э10: одобрение после срока брони объяснено', async () => {
  fake.db.camp_applications = [{ id: 'a1', camp_id: 'c1', child_name: 'Гость', child_birth: '2015-03-04', parent_name: 'Мама', parent_phone: '555 11 22', comment: null, status: 'new', created_at: '2026-11-10T08:00:00Z', decision_note: null, camp_tariffs: { name: 'Футболист' } }];
  fake.rpc.camp_application_decide = () => ({ error: { code: '22023', message: 'booking closed' } });
  render(<CampApplications camp={camp} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Принять' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Принять заявку' }));
  expect(await screen.findByText(/Срок брони прошел/)).toBeInTheDocument();
});
