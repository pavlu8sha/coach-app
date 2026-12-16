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
