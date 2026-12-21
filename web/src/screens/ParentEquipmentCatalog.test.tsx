import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ParentEquipmentCatalog } from './ParentEquipmentCatalog';
import { fake } from '../test/fakeSupabase';

describe('ParentEquipmentCatalog product photos', () => {
  it.each([
    ['Термобелье', '/img/kit-thermal.jpg'],
    ['Термобель\u0451', '/img/kit-thermal.jpg'],
    ['Шапка', '/img/kit-beanie.jpg'],
    ['Спортивный костюм', '/img/suit.jpg'],
  ])('shows the photo and preserves the actual order key for %s', (kit, path) => {
    const onPick = vi.fn();
    render(<ParentEquipmentCatalog kits={[{ kit, priceText: '90 ₾' }]}
      sizes={{ [kit]: ['128'] }} value="" onPick={onPick} label="Test" initiallyOpen />);
    const item = screen.getByRole('button');
    expect(item.querySelector('img')).toHaveAttribute('src', path);
    fireEvent.click(item);
    expect(onPick).toHaveBeenCalledWith(kit);
  });

  it('keeps a product without a bundled photo selectable', () => {
    const onPick = vi.fn();
    const kit = 'Новая позиция';
    render(<ParentEquipmentCatalog kits={[{ kit, priceText: '90 ₾' }]}
      sizes={{ [kit]: ['128'] }} value="" onPick={onPick} label="Test" initiallyOpen />);
    const item = screen.getByRole('button');
    expect(item.querySelector('img')).toBeNull();
    fireEvent.click(item);
    expect(onPick).toHaveBeenCalledWith(kit);
  });

  // #1329 (Р1–Р3): фото, загруженное администратором для позиции клуба.
  const renderOne = (kit: string, onPick = vi.fn()) => render(<ParentEquipmentCatalog kits={[{ kit, priceText: '90 ₾' }]}
    sizes={{ [kit]: ['128'] }} value="" onPick={onPick} label="Test" initiallyOpen />);

  it('Р1: загруженное фото показывается вместо встроенного и вместо заглушки', async () => {
    fake.rpc.eq_photo_list = () => [{ kit: 'Шапка' }, { kit: 'Новая позиция' }];
    fake.rpc.eq_photo_get = (a: { k: string }) => (a.k === 'Шапка' ? 'QUJD' : 'REVG');
    renderOne('Шапка');
    await waitFor(() => expect(screen.getByRole('button').querySelector('img')).toHaveAttribute('src', 'data:image/jpeg;base64,QUJD'));
  });

  it('Р1: загруженное фото у позиции без встроенного убирает заглушку', async () => {
    fake.rpc.eq_photo_list = () => [{ kit: 'Новая позиция' }];
    fake.rpc.eq_photo_get = () => 'REVG';
    renderOne('Новая позиция');
    await waitFor(() => expect(screen.getByRole('button').querySelector('img')).toHaveAttribute('src', 'data:image/jpeg;base64,REVG'));
    expect(screen.queryByText('Нет фото товара')).toBeNull();
  });

  it('Р1/Р2: пока фото грузится или функции нет в базе, остается встроенное фото, выбор работает', async () => {
    fake.rpc.eq_photo_list = () => ({ error: { message: 'Could not find the function public.eq_photo_list() in the schema cache' } });
    const onPick = vi.fn();
    renderOne('Шапка', onPick);
    const item = screen.getByRole('button');
    expect(item.querySelector('img')).toHaveAttribute('src', '/img/kit-beanie.jpg');
    await waitFor(() => expect(fake.rpcCalls('eq_photo_list')).toHaveLength(1));
    expect(item.querySelector('img')).toHaveAttribute('src', '/img/kit-beanie.jpg');
    fireEvent.click(item);
    expect(onPick).toHaveBeenCalledWith('Шапка');
  });

  it('Р2: ошибка загрузки одного фото не ломает витрину, остается встроенное', async () => {
    fake.rpc.eq_photo_list = () => [{ kit: 'Шапка' }];
    fake.rpc.eq_photo_get = () => ({ error: { message: 'boom' } });
    renderOne('Шапка');
    await waitFor(() => expect(fake.rpcCalls('eq_photo_get')).toHaveLength(1));
    expect(screen.getByRole('button').querySelector('img')).toHaveAttribute('src', '/img/kit-beanie.jpg');
  });

  it('Р2: если загруженное фото не открылось, показывается встроенное, потом заглушка (без цикла)', async () => {
    fake.rpc.eq_photo_list = () => [{ kit: 'Шапка' }];
    fake.rpc.eq_photo_get = () => 'QUJD';
    renderOne('Шапка');
    await waitFor(() => expect(screen.getByRole('button').querySelector('img')).toHaveAttribute('src', 'data:image/jpeg;base64,QUJD'));
    fireEvent.error(screen.getByRole('button').querySelector('img')!);
    expect(screen.getByRole('button').querySelector('img')).toHaveAttribute('src', '/img/kit-beanie.jpg');
    fireEvent.error(screen.getByRole('button').querySelector('img')!);
    expect(screen.getByRole('button').querySelector('img')).toBeNull();
    expect(screen.getByText('Нет фото товара')).toBeInTheDocument();
  });
});
