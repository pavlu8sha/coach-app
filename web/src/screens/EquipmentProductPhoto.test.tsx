import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Equipment from './Equipment';

// #1329: администратор загружает, заменяет и убирает фото товара в «Каталоге». Условия: docs/EQUIPMENT_PRODUCT_PHOTO_ACCEPTANCE.md (А1–А6).
const shrink = vi.hoisted(() => vi.fn());
vi.mock('../lib/equipmentPhoto', async importOriginal => ({ ...(await importOriginal<typeof import('../lib/equipmentPhoto')>()), shrinkProductPhoto: shrink }));

const goodFile = () => new File([new Uint8Array([1, 2, 3])], 'p.png', { type: 'image/png' });
function seed(uploaded: Record<string, string> = {}) {
  fake.db.equipment_orders = [];
  fake.db.players = [];
  fake.db.equipment_catalog = [{ kit: 'Гетры', price: 15, valid_from: '2026-08-01' }, { kit: 'Шапка', price: 20, valid_from: '2026-08-01' }];
  fake.rpc.eq_kit_sizes = () => [];
  fake.rpc.eq_photo_list = () => Object.keys(uploaded).map(kit => ({ kit }));
  fake.rpc.eq_photo_get = (a: { k: string }) => uploaded[a.k] ?? null;
}
const openCatalog = async () => { render(<Equipment />); fireEvent.click(await screen.findByRole('tab', { name: 'Каталог' })); await screen.findByRole('heading', { name: 'Каталог' }); };
const pickFile = (f: File) => fireEvent.change(screen.getByLabelText('Файл фото товара'), { target: { files: [f] } });

beforeEach(() => { shrink.mockReset(); shrink.mockResolvedValue({ base64: 'QUJD', preview: 'data:image/jpeg;base64,QUJD' }); });

describe('Фото товара в каталоге', () => {
  it('А1: без выбранной позиции из каталога фото загрузить нельзя, после выбора блок активен', async () => {
    seed();
    await openCatalog();
    expect(screen.getByRole('button', { name: 'Выбрать фото' })).toBeDisabled();
    fireEvent.click(await screen.findByText('Гетры'));
    expect(screen.getByRole('button', { name: 'Выбрать фото' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Сохранить фото' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Убрать фото' })).toBeDisabled();
  });

  it('А2: выбранный файл показывает превью и ничего не пишет, «Отменить» сбрасывает его', async () => {
    seed();
    await openCatalog();
    fireEvent.click(await screen.findByText('Гетры'));
    pickFile(goodFile());
    expect(await screen.findByAltText('Новое фото: Гетры')).toHaveAttribute('src', 'data:image/jpeg;base64,QUJD');
    expect(fake.rpcCalls('eq_photo_set')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Отменить' }));
    expect(screen.queryByAltText('Новое фото: Гетры')).toBeNull();
    expect(screen.getByRole('button', { name: 'Сохранить фото' })).toBeDisabled();
    expect(fake.rpcCalls('eq_photo_set')).toEqual([]);
  });

  it('А2: смена позиции сбрасывает несохраненный файл', async () => {
    seed();
    await openCatalog();
    fireEvent.click(await screen.findByText('Гетры'));
    pickFile(goodFile());
    await screen.findByAltText('Новое фото: Гетры');
    fireEvent.click(screen.getByText('Шапка'));
    await waitFor(() => expect(screen.queryByAltText('Новое фото: Гетры')).toBeNull());
    expect(fake.rpcCalls('eq_photo_set')).toEqual([]);
  });

  it('А3: файл, который не удалось подготовить, дает ошибку и не вызывает запись', async () => {
    seed();
    shrink.mockResolvedValue({ error: 'Не удалось открыть файл. Попробуйте другое фото.' });
    await openCatalog();
    fireEvent.click(await screen.findByText('Гетры'));
    pickFile(goodFile());
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось открыть файл');
    expect(fake.rpcCalls('eq_photo_set')).toEqual([]);
  });

  it('А4: «Сохранить фото» отправляет название позиции и base64 один раз', async () => {
    seed();
    fake.rpc.eq_photo_set = () => null;
    await openCatalog();
    fireEvent.click(await screen.findByText('Гетры'));
    pickFile(goodFile());
    await screen.findByAltText('Новое фото: Гетры');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить фото' }));
    expect(await screen.findByText('Фото сохранено. Родитель увидит его сразу.')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_photo_set')).toEqual([{ k: 'Гетры', photo: 'QUJD' }]);
    expect(screen.queryByAltText('Новое фото: Гетры')).toBeNull();
  });

  it('А4: во время запроса кнопки заблокированы, повторной отправки нет', async () => {
    seed();
    let release: (v: unknown) => void = () => {};
    fake.rpc.eq_photo_set = () => new Promise(r => { release = r; });
    await openCatalog();
    fireEvent.click(await screen.findByText('Гетры'));
    pickFile(goodFile());
    await screen.findByAltText('Новое фото: Гетры');
    const save = screen.getByRole('button', { name: 'Сохранить фото' });
    fireEvent.click(save);
    await waitFor(() => expect(save).toBeDisabled());
    fireEvent.click(save);
    expect(fake.rpcCalls('eq_photo_set')).toHaveLength(1);
    release(null);
    await screen.findByText('Фото сохранено. Родитель увидит его сразу.');
  });

  it('А4: ошибка базы показывается понятным текстом, превью остается для повтора', async () => {
    seed();
    fake.rpc.eq_photo_set = () => ({ error: { code: '42501', message: 'forbidden' } });
    await openCatalog();
    fireEvent.click(await screen.findByText('Гетры'));
    pickFile(goodFile());
    await screen.findByAltText('Новое фото: Гетры');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить фото' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Менять фото может только администратор.');
    expect(screen.getByAltText('Новое фото: Гетры')).toBeInTheDocument();
  });

  it('А4: функции нет в базе — подсказка про миграцию 0357', async () => {
    seed();
    fake.rpc.eq_photo_set = () => ({ error: { message: 'Could not find the function public.eq_photo_set(k, photo) in the schema cache' } });
    await openCatalog();
    fireEvent.click(await screen.findByText('Гетры'));
    pickFile(goodFile());
    await screen.findByAltText('Новое фото: Гетры');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить фото' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('миграция 0357');
  });

  it('А5: «Убрать фото» доступна только при загруженном фото и вызывает eq_photo_remove', async () => {
    seed({ Шапка: 'QUJD' });
    fake.rpc.eq_photo_remove = () => null;
    await openCatalog();
    fireEvent.click(await screen.findByText('Гетры'));
    expect(screen.getByRole('button', { name: 'Убрать фото' })).toBeDisabled();
    fireEvent.click(screen.getByText('Шапка'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Убрать фото' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Убрать фото' }));
    expect(await screen.findByText('Фото убрано.')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_photo_remove')).toEqual([{ k: 'Шапка' }]);
  });

  it('А6: сохранение цены и размеров работает как раньше', async () => {
    seed();
    fake.rpc.eq_sizes_save = () => null;
    await openCatalog();
    fireEvent.click(await screen.findByText('Гетры'));
    fireEvent.change(screen.getByLabelText('Размеры позиции'), { target: { value: '28-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить размеры' }));
    await screen.findByText(/Размеры сохранены/);
    expect(fake.rpcCalls('eq_sizes_save')).toEqual([{ k: 'Гетры', sizes: ['28-30'] }]);
    expect(fake.rpcCalls('eq_photo_set')).toEqual([]);
  });
});
