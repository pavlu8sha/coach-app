import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Coaches from './Coaches';
import TrainerRegistry from './TrainerRegistry';

const coach = {
  id: 'trainer1', revision: 2, display_name: 'Алекс', status: 'active', user_id: null, account: null,
  assignments: [{ group_id: 'g1', valid_from: '2025-01-01', valid_to: null }],
};
const data = { groups: [{ id: 'g1', name: 'U10' }, { id: 'g2', name: 'U12' }], trainers: [coach] };
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const open = async () => {
  render(<TrainerRegistry />);
  fireEvent.click(await screen.findByText('Алекс'));
};
const confirm = async (name: string) => fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }));

describe('Кадровый реестр #910', () => {
  beforeEach(() => { fake.rpc.trainer_list = () => data; });

  it('создает одноименную карточку без аккаунта с двумя группами и не выдает доступ', async () => {
    render(<Coaches />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Реестр' }));
    await click('Добавить тренера');
    fireEvent.change(screen.getByLabelText('Имя тренера'), { target: { value: ' Алекс ' } });
    fireEvent.click(screen.getByLabelText('U10'));
    fireEvent.click(screen.getByLabelText('U12'));
    await click('Сохранить');
    await screen.findByText('Карточка сохранена.');
    expect(fake.rpcCalls('trainer_save')).toEqual([{ p_trainer_id: expect.any(String), p_revision: 0, p_display_name: 'Алекс', p_groups: ['g1', 'g2'] }]);
    expect(fake.writes('coach_groups')).toHaveLength(0);
    expect(fake.rpcCalls('trainer_link_user')).toHaveLength(0);
  });

  it('отмена снятия группы не сохраняет, конфликт не затирает ввод', async () => {
    fake.rpc.trainer_save = () => ({ error: { message: 'trainer changed' } });
    await open();
    fireEvent.click(screen.getByLabelText('U10'));
    await click('Сохранить');
    await confirm('Отмена');
    expect(fake.rpcCalls('trainer_save')).toHaveLength(0);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Сохранить' })).toBeEnabled());
    await click('Сохранить');
    await confirm('Сохранить');
    expect(await screen.findByRole('alert')).toHaveTextContent('Карточка изменилась');
    expect(screen.getByLabelText('U10')).not.toBeChecked();
  });

  it('архив требует подтверждения, историю можно прочитать после деактивации', async () => {
    await open();
    await click('В архив');
    expect(fake.rpcCalls('trainer_set_status')).toHaveLength(0);
    fake.rpc.trainer_list = () => ({ ...data, trainers: [{ ...coach, status: 'inactive' }] });
    await confirm('В архив');
    await screen.findByText('Тренер перенесен в архив.');
    expect(fake.rpcCalls('trainer_set_status')).toEqual([{ p_trainer_id: coach.id, p_revision: 2, p_status: 'inactive' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Архив' }));
    fireEvent.click(screen.getByText('Алекс'));
    expect(screen.queryByLabelText('Имя тренера')).toBeNull();
    expect(screen.getByText('История назначений')).toBeInTheDocument();
    await click('Восстановить');
    await confirm('Восстановить');
    await screen.findByText('Тренер восстановлен.');
  });

  it('привязка запрашивает точный аккаунт и подтверждение, права не изменяются', async () => {
    fake.rpc.trainer_account = () => ({ id: 'u2', name: 'Алекс П.', telegram: '123456' });
    await open();
    fireEvent.change(screen.getByLabelText('Telegram ID пользователя'), { target: { value: '123456' } });
    await click('Привязать');
    expect(await screen.findByRole('dialog')).toHaveTextContent('Алекс П.');
    expect(fake.rpcCalls('trainer_link_user')).toHaveLength(0);
    await confirm('Привязать');
    await screen.findByText('Связь с аккаунтом обновлена.');
    expect(fake.rpcCalls('trainer_link_user')).toEqual([{ p_trainer_id: coach.id, p_revision: 2, p_user_id: 'u2' }]);
    expect(fake.writes('coach_groups')).toHaveLength(0);
  });

  it('ошибка чтения не подменяется пустым списком', async () => {
    fake.rpc.trainer_list = () => ({ error: { message: 'forbidden' } });
    render(<TrainerRegistry />);
    await screen.findByText('Не удалось загрузить тренеров');
    expect(screen.queryByText('Добавить тренера')).toBeNull();
    fake.rpc.trainer_list = () => data;
    await click('Повторить');
    await screen.findByText('Алекс');
  });
});
