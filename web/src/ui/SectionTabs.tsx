import { useId, useState, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode } from 'react';
import './SectionTabs.css';

interface Props<T extends string> {
  value: T;
  items: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
  wrap?: boolean;
  header?: (tabs: ReactNode) => ReactNode;
  panelProps?: Pick<ComponentPropsWithRef<'div'>, 'ref' | 'className' | 'style'>;
  children: ReactNode;
}

// Вкладки могут загружать данные и запрашивать подтверждение выхода.
// Стрелки перемещают только фокус. Enter и пробел активируют нативную кнопку.
export function SectionTabs<T extends string>({ value, items, label, onChange, wrap, header, panelProps, children }: Props<T>) {
  const id = useId();
  const [focused, setFocused] = useState<T | null>(null);
  const active = items.some(item => item.value === value) ? value : items[0]?.value;
  const stop = items.some(item => item.value === focused) ? focused : active;
  const layout = items.length > 4 || wrap ? 'many' : items.length === 4 ? 'quad' : items.length === 2 ? 'pair' : '';

  function move(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const count = items.length;
    let next: number;
    switch (e.key) {
      case 'ArrowLeft': next = (index + count - 1) % count; break;
      case 'ArrowRight': next = (index + 1) % count; break;
      case 'Home': next = 0; break;
      case 'End': next = count - 1; break;
      default: return;
    }
    e.preventDefault();
    const list = e.currentTarget.parentElement;
    const target = list?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next];
    if (!list || !target) return;
    target.focus();
    // При узкой горизонтальной полосе фокус сам не всегда прокручивает вкладку.
    if (list.scrollWidth > list.clientWidth) {
      const viewport = list.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      if (rect.right > viewport.right - 4) list.scrollLeft += rect.right - viewport.right + 4;
      else if (rect.left < viewport.left + 4) list.scrollLeft += rect.left - viewport.left - 4;
    }
  }

  const tabs = (
    <div className={('ks-seg ' + layout).trim()} role="tablist" aria-label={label}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(null); }}>
      {items.map((item, index) => (
        <button key={item.value} type="button" role="tab" id={id + '-tab-' + item.value}
          aria-controls={id + '-panel-' + item.value} aria-selected={active === item.value}
          tabIndex={stop === item.value ? 0 : -1} onFocus={() => setFocused(item.value)}
          onKeyDown={e => move(e, index)} onClick={() => onChange(item.value)}>
          {item.label}
        </button>
      ))}
    </div>
  );
  return <>
    {header ? header(tabs) : tabs}
    {/* Сохраняем обертку и измеренную высоту при переходе между разделами профиля. */}
    <div {...panelProps} role="tabpanel" id={id + '-panel-' + active}
      aria-labelledby={id + '-tab-' + active} tabIndex={0}>
      {children}
    </div>
    {items.filter(item => item.value !== active).map(item => (
      <div key={item.value} role="tabpanel" hidden id={id + '-panel-' + item.value}
        aria-labelledby={id + '-tab-' + item.value} />
    ))}
  </>;
}
