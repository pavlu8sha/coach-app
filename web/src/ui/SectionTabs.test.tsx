// @ts-expect-error в проекте нет типов node; vitest читает CSS напрямую
import { readFileSync } from 'node:fs';
import { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SectionTabs } from './SectionTabs';

const items = ['One', 'Two', 'Three', 'Four'].map(value => ({ value, label: value }));
function Example({ name = 'Sections' }) {
  const [value, setValue] = useState('Two');
  return <SectionTabs label={name} items={items} value={value} onChange={setValue}>
    <p>Content {value}</p>
  </SectionTabs>;
}

describe('SectionTabs #1018', () => {
  it('связывает вкладки с панелями даже при одинаковых значениях в двух экземплярах', () => {
    render(<><Example /><Example name="Other" /></>);
    const tabs = screen.getAllByRole('tab');
    expect(new Set(tabs.map(t => t.id)).size).toBe(8);
    for (const tab of tabs) {
      const panel = document.getElementById(tab.getAttribute('aria-controls')!);
      expect(panel).toHaveAttribute('role', 'tabpanel');
      expect(panel).toHaveAttribute('aria-labelledby', tab.id);
      if (tab.tabIndex === 0) {
        expect(panel).toBeVisible();
        expect(panel).toHaveTextContent('Content Two');
      } else {
        expect(panel).not.toBeVisible();
        expect(panel).toBeEmptyDOMElement();
      }
    }
    fireEvent.click(within(screen.getByRole('tablist', { name: 'Other' })).getByText('Three'));
    expect(screen.getByRole('tabpanel', { name: 'Three' })).toHaveTextContent('Content Three');
    expect(screen.getByRole('tabpanel', { name: 'Two' })).toHaveAttribute('tabindex', '0');
  });

  it('стрелки идут по кругу, Home и End перемещают фокус без загрузки разделов', () => {
    const change = vi.fn();
    render(<SectionTabs label="Sections" items={items} value="Two" onChange={change}>Current</SectionTabs>);
    const tabs = screen.getAllByRole('tab');
    act(() => tabs[1].focus());
    for (const [key, index] of [['ArrowRight', 2], ['Home', 0], ['ArrowLeft', 3], ['ArrowRight', 0], ['End', 3]] as const) {
      fireEvent.keyDown(document.activeElement!, { key });
      expect(tabs[index]).toHaveFocus();
      expect(tabs.filter(t => t.tabIndex === 0)).toEqual([tabs[index]]);
      expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    }
    expect(change).not.toHaveBeenCalled();
    act(() => screen.getByRole('tabpanel').focus());
    expect(tabs[1].tabIndex).toBe(0);
  });

  it('прокручивает узкую горизонтальную полосу к вкладке в фокусе, но не выбирает ее', () => {
    const change = vi.fn();
    render(<SectionTabs label="Sections" items={items} value="Two" onChange={change}>Current</SectionTabs>);
    const list = screen.getByRole('tablist');
    const tabs = screen.getAllByRole('tab');
    Object.defineProperties(list, { scrollWidth: { value: 334 }, clientWidth: { value: 200 } });
    vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 200, 48));
    vi.spyOn(tabs[0], 'getBoundingClientRect').mockImplementation(() => new DOMRect(4 - list.scrollLeft, 4, 80, 40));
    vi.spyOn(tabs[3], 'getBoundingClientRect').mockImplementation(() => new DOMRect(240 - list.scrollLeft, 4, 90, 40));
    act(() => tabs[1].focus());
    fireEvent.keyDown(tabs[1], { key: 'End' });
    expect(tabs[3]).toHaveFocus();
    expect(list.scrollLeft).toBe(134);
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(tabs[3], { key: 'Home' });
    expect(tabs[0]).toHaveFocus();
    expect(list.scrollLeft).toBe(0);
    expect(change).not.toHaveBeenCalled();
  });

  it('длинные подписи в равной сетке вкладок переносятся внутри кнопки (#1466)', () => {
    const css: string = readFileSync('src/ui/kit.css', 'utf8');
    const grid = css.match(/\.ks-seg\.many\s*\{([^}]*)\}/)?.[1] ?? '';
    const button = css.match(/\.ks-seg\.many button\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(grid).toMatch(/grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
    expect(button).toMatch(/min-width:\s*0/);
    expect(button).toMatch(/white-space:\s*normal/);
    expect(button).toMatch(/overflow-wrap:\s*anywhere/);

    const longItems = ['Абонемент', 'К оплате', 'Занятия', 'Посещаемость', 'Экипировка', 'Матчи', 'Баллы']
      .map((label, i) => ({ value: String(i), label }));
    const change = vi.fn();
    render(<SectionTabs label="Карточка" items={longItems} value="3" onChange={change}>Content</SectionTabs>);
    expect(screen.getByRole('tablist')).toHaveClass('many');
    const attendance = screen.getByRole('tab', { name: 'Посещаемость' });
    const last = screen.getByRole('tab', { name: 'Баллы' });
    act(() => attendance.focus());
    fireEvent.keyDown(attendance, { key: 'End' });
    expect(last).toHaveFocus();
    expect(attendance).toHaveAttribute('aria-selected', 'true');
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(last);
    expect(change).toHaveBeenCalledWith('6');
  });

  it('если выход требует подтверждения, вкладка не меняется до согласия', () => {
    const change = vi.fn();
    const view = (value: string) => <SectionTabs items={items} value={value} label="Guard" onChange={change}>{value}</SectionTabs>;
    const { rerender } = render(view('One'));
    const two = screen.getByRole('tab', { name: 'Two' });
    act(() => two.focus());
    fireEvent.click(two);
    expect(change).toHaveBeenCalledWith('Two');
    expect(screen.getByRole('tabpanel', { name: 'One' })).toBeVisible();
    rerender(view('Two'));
    expect(two).toHaveFocus();
    expect(screen.getByRole('tabpanel', { name: 'Two' })).toBeVisible();
  });
});
