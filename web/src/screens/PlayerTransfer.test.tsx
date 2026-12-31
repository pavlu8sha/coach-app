import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { backStack } from '../nav/backStack';
import PlayerEdit, { type PlayerForm } from './PlayerEdit';

// Условия: docs/PLAYER_GROUP_TRANSFER_ACCEPTANCE.md, П1-П7 (миграция 0364).
const groups = [{ id: 'g1', name: 'U9-A' }, { id: 'g2', name: 'Isani' }];
const initial: PlayerForm = { id: 'p1', full_name: 'Тестовый Игрок', first_name: null, last_name: null, primary_position: null, jersey_number: null, jersey_team: null, jersey_season_start: null, birth_date: null, group_id: 'g1', status: 'active' };
const preview = { from_group_id: 'g1', to_group_id: 'g2', date: '2026-12-21', current_since: '2026-11-01', month_row: 'moves', paid: 0, amount_due: 165, jersey_reset: false, month_group_id: 'g1', applied: false, expectation: { stamp: 'sample' } };
const open = (init = initial, onDone = vi.fn()) => render(<PlayerEdit initial={init} groups={groups} clubId="c1" onDone={onDone} onCancel={() => {}} />);
const start = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Перевести в другую группу' }));
  fireEvent.change(screen.getByLabelText('Новая группа'), { target: { value: 'g2' } });
};

describe('Перевод игрока в другую группу (0364)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-21T09:00:00Z')); // 21 декабря в Тбилиси
    fake.db.player_group_history = [{ player_id: 'p1', group_id: 'g1', valid_from: '2026-11-01', valid_to: null }];
    fake.rpc.player_transfer_group = (a: { apply: boolean }) => ({ ...preview, applied: a.apply });
  });
  afterEach(() => vi.useRealTimers());

  it('П1: у существующего игрока поле «Группа» только для чтения и есть кнопка перевода; у нового поле работает', async () => {
    open();
    expect(await screen.findByRole('button', { name: 'Перевести в другую группу' })).toBeInTheDocument();
    expect((screen.getByLabelText('Группа') as HTMLSelectElement).disabled).toBe(true);
  });
  it('П1: у нового игрока кнопки перевода нет, поле «Группа» работает', () => {
    open({ ...initial, id: undefined });
    expect(screen.queryByRole('button', { name: 'Перевести в другую группу' })).toBeNull();
    expect((screen.getByLabelText('Группа') as HTMLSelectElement).disabled).toBe(false);
  });
  it('П2: дата по умолчанию сегодня, границы от дня после начала группы до сегодня; текущая группа не предлагается', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести в другую группу' }));
    const input = screen.getByLabelText('Дата перевода') as HTMLInputElement;
    expect(input.value).toBe('2026-12-21');
    expect(input.max).toBe('2026-12-21');
    await waitFor(() => expect(input.min).toBe('2026-11-02'));
    const options = Array.from((screen.getByLabelText('Новая группа') as HTMLSelectElement).options).map(o => o.textContent);
    expect(options).toEqual(['Выберите группу', 'Isani']);
  });
  it('П2/П3: предпросмотр вызывает функцию с apply = false и показывает, что месяц перейдет; «Перевести» только после него', async () => {
    open();
    await start();
    expect(screen.queryByRole('button', { name: 'Перевести' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    expect(await screen.findByText(/Из U9-A в Isani с 21\.12\.2026/)).toBeInTheDocument();
    expect(screen.getByText(/Абонемент за текущий месяц перейдет в Isani/)).toBeInTheDocument();
    expect(fake.rpcCalls('player_transfer_group')).toEqual([{ p: 'p1', new_group: 'g2', d: '2026-12-21', apply: false }]);
    fireEvent.change(screen.getByLabelText('Дата перевода'), { target: { value: '2026-12-20' } });
    expect(screen.queryByRole('button', { name: 'Перевести' })).toBeNull();
  });
  it('П3: платеж за месяц и сброс номера показываются в предпросмотре', async () => {
    fake.rpc.player_transfer_group = () => ({ ...preview, month_row: 'stays', paid: 100, jersey_reset: true, month_group_id: 'g1' });
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    expect(await screen.findByText(/Абонемент остается в U9-A. Итог по платежам: 100 ₾/)).toBeInTheDocument();
    expect(screen.getByText(/Игровой номер будет снят/)).toBeInTheDocument();
  });
  it('П8: абонемент следующего месяца: переходит, остается или не упоминается', async () => {
    const show = async (extra: object) => {
      fake.rpc.player_transfer_group = () => ({ ...preview, ...extra });
      const v = open();
      await start();
      fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Показать, что изменится' })).toBeEnabled());
      return v;
    };
    let v = await show({ next_month_row: 'moves', next_month_group_id: 'g2', next_paid: 0 });
    expect(await screen.findByText('Абонемент за следующий месяц перейдет в Isani, платежей по нему нет.')).toBeInTheDocument();
    v.unmount();
    v = await show({ next_month_row: 'stays', next_month_group_id: 'g1', next_paid: 50 });
    expect(await screen.findByText('За следующий месяц уже есть операции. Абонемент остается в U9-A. Итог по платежам: 50 ₾.')).toBeInTheDocument();
    v.unmount();
    v = await show({ next_month_row: 'none', next_month_group_id: null, next_paid: 0 });
    expect(await screen.findByText(/Из U9-A в Isani/)).toBeInTheDocument();
    expect(screen.queryByText(/следующий месяц/)).toBeNull();
    v.unmount();
    await show({ next_month_row: 'later', next_month_group_id: null, next_paid: 0 }); // неизвестный ответ не считается предпросмотром
    expect(await screen.findByText('Не удалось загрузить предпросмотр. Попробуйте еще раз.')).toBeInTheDocument();
  });
  it('П4: подтверждение с датой, точным снимком и обновление формы', async () => {
    const onDone = vi.fn();
    open(initial, onDone);
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести' }));
    expect(await screen.findByText('Перевести Тестовый Игрок в Isani с 21.12.2026?')).toBeInTheDocument();
    expect(fake.rpcCalls('player_transfer_group').length).toBe(1);
    const dialog = screen.getByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Перевести')!);
    expect(await screen.findByText('Готово. Группа игрока обновлена.')).toBeInTheDocument();
    expect(screen.getByLabelText('Группа')).toHaveValue('g2');
    expect(onDone).not.toHaveBeenCalled();
    expect(fake.rpcCalls('player_transfer_group')[1]).toEqual({ p: 'p1', new_group: 'g2', d: '2026-12-21', apply: true, p_expected: { stamp: 'sample' } });
  });
  it('П4: отмена подтверждения ничего не применяет', async () => {
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Отмена')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.rpcCalls('player_transfer_group').length).toBe(1);
  });
  it('П5: сбой применения показывает понятный текст без внутренних деталей, кнопка не зависает', async () => {
    fake.rpc.player_transfer_group = (a: { apply: boolean }) => (a.apply ? { error: { message: 'boom secret', code: 'XX000' } } : preview);
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Перевести')!);
    await waitFor(() => expect(document.querySelector('p.error, [role="alert"]')).not.toBeNull());
    expect(screen.queryByText(/boom secret/)).toBeNull();
    expect((screen.getByRole('button', { name: 'Показать, что изменится' }) as HTMLButtonElement).disabled).toBe(false);
  });
  it('П6: если функции в базе нет, остается прежнее поле «Группа»', async () => {
    fake.rpc.player_transfer_group = () => ({ error: { message: 'Could not find the function public.player_transfer_group(p, new_group, d, apply) in the schema cache', code: 'PGRST202' } });
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Перевести в другую группу' })).toBeNull());
    expect((screen.getByLabelText('Группа') as HTMLSelectElement).disabled).toBe(false);
  });
  it('П7: системная «Назад» закрывает панель перевода, обработчик снимается', async () => {
    open();
    const baseline = backStack().size();
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести в другую группу' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Новая группа')).toBeInTheDocument();
      expect(backStack().size()).toBe(baseline + 1);
    });
    act(() => { expect(backStack().invoke()).toBe(true); });
    await waitFor(() => {
      expect(screen.queryByLabelText('Новая группа')).toBeNull();
      expect(backStack().size()).toBe(baseline);
    });
  });
  it('П3: при несохраненных правках формы перевод недоступен', async () => {
    open();
    await screen.findByRole('button', { name: 'Перевести в другую группу' });
    fireEvent.change(screen.getByLabelText('Дата рождения'), { target: { value: '2017-03-10' } });
    expect((screen.getByRole('button', { name: 'Перевести в другую группу' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Сначала сохраните или отмените изменения в форме.')).toBeInTheDocument();
  });
  const applyFromPreview = async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Перевести')!);
  };

  it('payment history remains attached to the real subscription group, not the last group', async () => {
    fake.rpc.player_transfer_group = () => ({ ...preview, month_row: 'stays', paid: 0, month_group_id: 'g2' });
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    expect(await screen.findByText(/Абонемент остается в Isani. Итог по платежам: 0 ₾/)).toBeInTheDocument();
  });
  it('underlying profile is disabled while transfer is open', async () => {
    open();
    await start();
    expect(screen.getByLabelText('Дата рождения')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull();
  });
  it('a changed preview never reverts to the legacy editor or silently succeeds', async () => {
    fake.rpc.player_transfer_group = ({ apply }: { apply: boolean }) => apply
      ? { error: { code: '40001', message: 'PLAYER_TRANSFER_PREVIEW_STALE' } } : preview;
    open();
    await applyFromPreview();
    expect(await screen.findByRole('alert')).toHaveTextContent('Проверьте предпросмотр еще раз.');
    expect(screen.queryByRole('button', { name: 'Перевести' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Показать, что изменится' })).toBeEnabled();
  });
  it.each([null, preview, { error: { code: 'PGRST202', message: 'Could not find the function public.player_transfer_group(d, p_expected) in the schema cache' } }])(
    'an unconfirmed apply result never reports success or opens legacy: %j', async invalid => {
      fake.rpc.player_transfer_group = ({ apply }: { apply: boolean }) => apply ? invalid : preview;
      open();
      await applyFromPreview();
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(screen.queryByText('Готово. Группа игрока обновлена.')).toBeNull();
      expect(screen.getByLabelText('Новая группа')).toBeInTheDocument();
    }
  );
  it('a late preview cannot reappear after closing and reopening for the same date/group', async () => {
    let release!: (value: typeof preview) => void;
    fake.rpc.player_transfer_group = () => new Promise(resolve => { release = resolve; });
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    await waitFor(() => expect(fake.rpcCalls('player_transfer_group')).toHaveLength(1));
    expect(backStack().invoke()).toBe(true);
    await waitFor(() => expect(screen.queryByLabelText('Новая группа')).toBeNull());
    await start();
    release(preview);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Показать, что изменится' })).toBeEnabled());
    expect(screen.queryByRole('button', { name: 'Перевести' })).toBeNull();
  });
  it('a changed admin session after preview does not send apply', async () => {
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести' }));
    fake.user = { id: 'different-user' };
    const dialog = screen.getByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Перевести')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось подтвердить вход.');
    expect(fake.rpcCalls('player_transfer_group')).toHaveLength(1);
  });
  it('an already open edit form does not undo a later transfer', async () => {
    fake.rpc.player_save_group_checked = () => ({ error: { code: '40001', message: 'PLAYER_GROUP_CHANGED' } });
    const onDone = vi.fn();
    open(initial, onDone);
    fireEvent.change(screen.getByLabelText('Дата рождения'), { target: { value: '2017-03-10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Группа игрока изменилась.');
    expect(screen.getByLabelText('Дата рождения')).toHaveValue('2017-03-10');
    expect(fake.rpcCalls('player_save_group_checked')[0]).toMatchObject({ p_expected_group: 'g1', p_keep_jersey: true });
    expect(fake.rpcCalls('player_save')).toHaveLength(0);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('Back first cancels confirmation without a write, then closes the transfer panel', async () => {
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(backStack().invoke()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByLabelText('Новая группа')).toBeInTheDocument();
    expect(fake.rpcCalls('player_transfer_group')).toHaveLength(1);
    backStack().invoke();
    await waitFor(() => expect(screen.queryByLabelText('Новая группа')).toBeNull());
  });

  it('an absent response after a successful preview does not silently return to legacy', async () => {
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    expect(await screen.findByRole('button', { name: 'Перевести' })).toBeEnabled();
    fake.rpc.player_transfer_group = () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.player_transfer_group(d, g) in the schema cache' } });
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText('Новая группа')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Перевести' })).toBeNull();
  });

});
