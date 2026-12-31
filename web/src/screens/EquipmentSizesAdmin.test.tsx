import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Equipment from './Equipment';

// #652: админ задает размеры позиций в «Каталоге». Условия: docs/acceptance/eq-652-one-size-kits-2026-12-10.md (О9–О12).
function seed(sizes: { kit: string; size: string; sort: number }[] = []) {
  fake.db.equipment_orders = [];
  fake.db.players = [];
  fake.db.equipment_catalog = [{ kit: 'Гетры', price: 15, valid_from: '2026-08-01' }, { kit: 'Шапка', price: 20, valid_from: '2026-08-01' }];
  fake.rpc.eq_kit_sizes = () => sizes;
}
const openCatalog = async () => { render(<Equipment />); fireEvent.click(await screen.findByRole('button', { name: 'Каталог' })); await screen.findByRole('heading', { name: 'Каталог' }); };

describe('Размеры позиций в каталоге', () => {
  it('О9: у позиций видно, какие размеры заданы и у каких не заданы', async () => {
    seed([{ kit: 'Гетры', size: '28-30', sort: 1 }, { kit: 'Гетры', size: '31-33', sort: 2 }]);
    await openCatalog();
    expect(await screen.findByText('Размеры: 28-30, 31-33')).toBeInTheDocument();
    expect(screen.getByText('Размеры не заданы')).toBeInTheDocument();
  });

  it('О10: выбранной позиции администратор вводит размеры через запятую, уходит eq_sizes_save с массивом без пустых и повторов', async () => {
    seed();
    await openCatalog();
    fireEvent.click(await screen.findByText('Гетры'));
    fake.rpc.eq_sizes_save = () => null;
    fireEvent.change(screen.getByLabelText('Размеры позиции'), { target: { value: '28-30, 31-33,, 34-36 ; 28-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить размеры' }));
    await screen.findByText(/Размеры сохранены/);
    expect(fake.rpcCalls('eq_sizes_save')).toEqual([{ k: 'Гетры', sizes: ['28-30', '31-33', '34-36'] }]);
  });

  it('О11: «Единый» для шапки сохраняется как один размер', async () => {
    seed();
    await openCatalog();
    fireEvent.click(await screen.findByText('Шапка'));
    fake.rpc.eq_sizes_save = () => null;
    fireEvent.change(screen.getByLabelText('Размеры позиции'), { target: { value: 'Единый' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить размеры' }));
    await waitFor(() => expect(fake.rpcCalls('eq_sizes_save')).toEqual([{ k: 'Шапка', sizes: ['Единый'] }]));
  });

  it('О12: ошибка сервера показывается понятным текстом, без позиции из каталога поле размеров недоступно', async () => {
    seed();
    await openCatalog();
    expect(screen.getByLabelText('Размеры позиции')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Сохранить размеры' })).toBeDisabled();
    fireEvent.click(await screen.findByText('Гетры'));
    fake.rpc.eq_sizes_save = () => ({ error: { message: 'bad size list' } });
    fireEvent.change(screen.getByLabelText('Размеры позиции'), { target: { value: '28-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить размеры' }));
    expect(await screen.findByText(/Размеры указаны неверно/)).toBeInTheDocument();
  });
});

describe('Размеры позиций: загрузка и ошибка (ревью PR 1037, P2)', () => {
  it('до ответа eq_kit_sizes сохранить размеры нельзя, подписей «не заданы» нет; после ответа можно', async () => {
    seed([{ kit: 'Гетры', size: '28-30', sort: 1 }]);
    let release: (v: unknown) => void = () => {};
    fake.rpc.eq_kit_sizes = () => new Promise(res => { release = res; });
    await openCatalog();
    fireEvent.click(await screen.findByText('Гетры'));
    expect(screen.getByLabelText('Размеры позиции')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Сохранить размеры' })).toBeDisabled();
    expect(screen.queryByText('Размеры не заданы')).toBeNull();
    release([{ kit: 'Гетры', size: '28-30', sort: 1 }]);
    await screen.findByText('Размеры: 28-30');
    fireEvent.click(screen.getByText('Гетры'));
    await waitFor(() => expect(screen.getByLabelText('Размеры позиции')).not.toBeDisabled());
    expect(screen.getByLabelText('Размеры позиции')).toHaveValue('28-30');
  });

  it('ошибка загрузки размеров: сообщение и «Повторить», eq_sizes_save не вызывается, существующий список не стирается; после повтора работает', async () => {
    seed();
    let fail = true;
    fake.rpc.eq_kit_sizes = () => (fail ? { error: { message: 'network down' } } : [{ kit: 'Гетры', size: '28-30', sort: 1 }]);
    fake.rpc.eq_sizes_save = () => null;
    await openCatalog();
    expect(await screen.findByText(/Не удалось загрузить размеры/)).toBeInTheDocument();
    fireEvent.click(await screen.findByText('Гетры'));
    expect(screen.getByLabelText('Размеры позиции')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Сохранить размеры' })).toBeDisabled();
    expect(fake.rpcCalls('eq_sizes_save')).toHaveLength(0);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await screen.findByText('Размеры: 28-30');
    fireEvent.click(screen.getByText('Гетры'));
    await waitFor(() => expect(screen.getByLabelText('Размеры позиции')).toHaveValue('28-30'));
    fireEvent.change(screen.getByLabelText('Размеры позиции'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить размеры' }));
    await screen.findByText(/Размеры убраны/);
    expect(fake.rpcCalls('eq_sizes_save')).toEqual([{ k: 'Гетры', sizes: [] }]);
  });

  it('rejected promise тоже считается ошибкой загрузки', async () => {
    seed();
    fake.rpc.eq_kit_sizes = () => { throw new Error('boom'); };
    await openCatalog();
    expect(await screen.findByText(/Не удалось загрузить размеры/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Сохранить размеры' })).toBeDisabled();
  });
});
