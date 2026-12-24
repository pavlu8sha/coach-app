import { useState } from 'react';
import { EquipmentSizeSuggestions } from './EquipmentSizeSuggestions';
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

describe('shared catalog staff ordering', () => {
  it('uses the same product list and photos; only staff can select missing-size products', () => {
    const onPick = vi.fn();
    const kits = [{ kit: 'Термобелье', priceText: '90 ₾' }, { kit: 'Шапка', priceText: '30 ₾' }];
    const sizes = { 'Термобелье': ['128', '140'] };
    const props = { kits, sizes, value: '', onPick, label: 'Test', initiallyOpen: true };
    const { rerender } = render(<ParentEquipmentCatalog {...props} />);
    expect(screen.getByRole('button', { name: /Шапка/ })).toBeDisabled();
    rerender(<ParentEquipmentCatalog {...props} selected={['Термобелье']} allowMissingSizes />);
    expect(screen.getByRole('button', { name: /Термобелье/ })).toHaveAttribute('aria-pressed', 'true');
    const hat = screen.getByRole('button', { name: /Шапка/ });
    expect(hat).not.toBeDisabled();
    expect(hat.querySelector('img')).toHaveAttribute('src', '/img/kit-beanie.jpg');
    fireEvent.click(hat);
    expect(onPick).toHaveBeenCalledWith('Шапка');
  });

  it('suggests exact catalog sizes and preserves an existing custom or blank admin size', () => {
    function Fixture() {
      const [size, setSize] = useState('старый');
      return <EquipmentSizeSuggestions sizes={['128', 'Единый']} value={size} label="Test" onChange={setSize} />;
    }
    render(<Fixture />);
    const choices = screen.getByRole('combobox', { name: 'Test' });
    const field = () => screen.getByRole('textbox', { name: 'Test — Другой' });
    // Р3: размер не из списка не теряется
    expect(field()).toHaveValue('старый');
    expect(screen.getByRole('option', { name: 'Другой', selected: true })).toBeInTheDocument();
    // Р2: выбран размер из списка — ручного поля нет
    fireEvent.change(choices, { target: { value: '128' } });
    expect(choices).toHaveValue('128');
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.change(choices, { target: { value: '' } });
    expect(choices).toHaveValue('');
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.change(choices, { target: { value: (screen.getByRole('option', { name: 'Другой' }) as HTMLOptionElement).value } });
    expect(field()).toHaveValue('');
    fireEvent.change(field(), { target: { value: '128' } }); // совпало со списком во время набора: поле остается
    expect(field()).toHaveValue('128');
    fireEvent.change(field(), { target: { value: '128-134' } });
    expect(field()).toHaveValue('128-134');
  });
});
