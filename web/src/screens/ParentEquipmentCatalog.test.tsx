import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ParentEquipmentCatalog } from './ParentEquipmentCatalog';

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
});
