import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { dirtyGuard } from '../nav';
import { clubTheme, standardTheme } from '../ui/clubTheme';
import { setClubColor } from '../ui/telegram-theme';
import ClubColor, { CLUB_COLORS } from './ClubColor';

// Условия: docs/CLUB_THEME_ACCEPTANCE.md, Ц9–Ц12
const root = document.documentElement;
const preview = () => screen.getByRole('group', { name: 'Как это выглядит' });
const previewFill = () => preview().style.getPropertyValue('--ks-fill');
const code = () => screen.getByLabelText('Свой цвет, код');
const save = () => screen.getByRole('button', { name: 'Сохранить цвет' });
const show = (saved?: string) => {
  const onSaved = vi.fn();
  return { onSaved, ...render(<ClubColor clubId="c1" saved={saved} onSaved={onSaved} />) };
};
const written = () => fake.rpcCalls('club_setting_write');

beforeEach(() => { localStorage.setItem('ks-theme', 'light'); setClubColor(null); });

describe('Цвет клуба', () => {
  it('Ц9: 11 готовых цветов, без своего выбран стандартный, сохранять и сбрасывать нечего', () => {
    show();
    expect(screen.getAllByRole('radio')).toHaveLength(11);
    expect(CLUB_COLORS).toHaveLength(11);
    expect(screen.getByRole('radio', { name: 'Стандартный' })).toBeChecked();
    expect(save()).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Вернуть стандартный' })).toBeNull();
    expect(previewFill()).toBe('#25335a');
  });

  it('Ц10, Ц12: до сохранения меняется только предпросмотр, после сохранения все приложение', async () => {
    const { onSaved } = show();
    fireEvent.click(screen.getByRole('radio', { name: 'Красный' }));
    expect(previewFill()).toBe('#c8102e');
    expect(root.style.getPropertyValue('--ks-fill')).toBe('');
    expect(written()).toHaveLength(0);
    fireEvent.click(save());
    expect(await screen.findByText(/^Сохранено\./)).toBeInTheDocument();
    expect(written()).toEqual([{ expected_club: 'c1', setting_key: 'brand.color', setting_scope: '', setting_value: '#c8102e' }]);
    expect(root.style.getPropertyValue('--ks-fill')).toBe('#c8102e');
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('Ц9: свой код сохраняется в нижнем регистре', async () => {
    show();
    fireEvent.change(code(), { target: { value: ' #AB12CD ' } });
    expect(previewFill()).toBe('#ab12cd');
    fireEvent.click(save());
    await waitFor(() => expect(written()[0]).toMatchObject({ setting_value: '#ab12cd' }));
  });

  it('Ц11: почти белый и неверный код не сохраняются, экран объясняет почему', () => {
    show();
    fireEvent.change(code(), { target: { value: '#fffbe6' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Цвет слишком светлый');
    expect(save()).toBeDisabled();
    fireEvent.change(code(), { target: { value: 'красный' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Код цвета: # и шесть знаков');
    expect(save()).toBeDisabled();
  });

  it('код стандартного цвета — это стандартная тема, а не похожая', () => {
    show('#c8102e');
    fireEvent.change(code(), { target: { value: '#25335A' } });
    expect(screen.getByRole('radio', { name: 'Стандартный' })).toBeChecked();
    expect(preview().style.getPropertyValue('--ks-bg')).toBe(standardTheme('light').bg);
  });

  it('Ц9: «Вернуть стандартный» удаляет настройку и снимает цвет', async () => {
    setClubColor('#c8102e');
    show('#c8102e');
    expect(screen.getByRole('radio', { name: 'Красный' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть стандартный' }));
    await waitFor(() => expect(written()).toEqual([expect.objectContaining({ setting_key: 'brand.color', setting_value: null })]));
    await waitFor(() => expect(root.style.getPropertyValue('--ks-fill')).toBe(''));
  });

  it('ошибка сохранения: приложение не перекрашено, выбор остается', async () => {
    fake.rpc.club_setting_write = () => ({ data: null, error: { message: 'boom' } });
    const { onSaved } = show();
    fireEvent.click(screen.getByRole('radio', { name: 'Зеленый' }));
    fireEvent.click(save());
    expect(await screen.findByText(/Не удалось сохранить цвет/)).toBeInTheDocument();
    expect(root.style.getPropertyValue('--ks-fill')).toBe('');
    expect(screen.getByRole('radio', { name: 'Зеленый' })).toBeChecked();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('Ц10: несохраненный выбор держит защиту от ухода', () => {
    show();
    expect(dirtyGuard.isDirty()).toBe(false);
    fireEvent.click(screen.getByRole('radio', { name: 'Красный' }));
    expect(dirtyGuard.isDirty()).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Стандартный' }));
    expect(dirtyGuard.isDirty()).toBe(false);
  });

  it('предпросмотр следует за темой экрана', () => {
    show('#00843d');
    expect(previewFill()).toBe(clubTheme('#00843d', 'light').fill);
    act(() => { localStorage.setItem('ks-theme', 'dark'); setClubColor(null); });
    expect(previewFill()).toBe(clubTheme('#00843d', 'dark').fill);
  });
});
