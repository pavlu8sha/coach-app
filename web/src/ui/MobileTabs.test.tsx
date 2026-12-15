import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NavProvider, dirtyGuard, useActiveRoot, useNav } from '../nav';
import { MobileTabs } from './MobileTabs';

const tabs = [
  { value: 'a', label: 'А', icon: 'user' },
  { value: 'b', label: 'Б', icon: 'calendar' },
  { value: 'c', label: 'В', icon: 'info' },
] as const;

function Screen() {
  const [tab, setTab] = useActiveRoot<'a' | 'b' | 'c'>('a');
  return <MobileTabs value={tab} onChange={setTab} label="Разделы" items={[...tabs]}>
    <Content />
  </MobileTabs>;
}
function Content() {
  const nav = useNav();
  return <main>
    <button onClick={() => nav.push('details')}>Открыть</button>
    <p>{nav.top.screen}</p>
    <label>Черновик<input defaultValue="текст" /></label>
    <div>Список</div>
    <div className="ks-gallery"><span>Карусель</span></div>
    <div style={{ overflowX: 'auto' }}><span>Широкий блок</span></div>
    <form><span>Форма</span></form>
    <details><summary>Раскрываемый блок</summary><p>Содержимое</p></details>
  </main>;
}
function setup(reduced = false) {
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: reduced })));
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const selectionChanged = vi.fn();
  vi.stubGlobal('Telegram', { WebApp: { initData: 'x', isVersionAtLeast: () => true, HapticFeedback: { selectionChanged } } });
  render(<NavProvider initial="a"><Screen /></NavProvider>);
  return { scroll, selectionChanged };
}

describe('#1129', () => {
  it('M1/M4: повторный тап прокручивает вложенный экран, не сбрасывает правки и не вибрирует', () => {
    const { scroll, selectionChanged } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Открыть' }));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'черновик' } });
    const token = Symbol();
    dirtyGuard.set(token, true);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'А' }));
      expect(scroll).toHaveBeenLastCalledWith({ top: 0, behavior: 'smooth' });
      expect(screen.getByText('details')).toBeInTheDocument();
      expect(input).toHaveValue('черновик');
      expect(selectionChanged).not.toHaveBeenCalled();
    } finally { dirtyGuard.set(token, false); }
    fireEvent.click(screen.getByRole('button', { name: 'Б' }));
    expect(selectionChanged).toHaveBeenCalledTimes(1);
  });

  it('M1: старый Telegram игнорирует отклик, не мешая переключению', () => {
    const { selectionChanged } = setup();
    window.Telegram!.WebApp!.isVersionAtLeast = () => false;
    fireEvent.click(screen.getByRole('button', { name: 'Б' }));
    expect(screen.getByRole('button', { name: 'Б' })).toHaveAttribute('aria-current', 'page');
    expect(selectionChanged).not.toHaveBeenCalled();
  });

  it('M4: reduced motion прокручивает без плавности', () => {
    const { scroll } = setup(true);
    fireEvent.click(screen.getByRole('button', { name: 'А' }));
    expect(scroll).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' });
  });

  it('M3: скрывает клавиатуру только после вертикального touch-жеста с реальным скроллом и не очищает поле', () => {
    setup();
    const input = screen.getByRole('textbox');
    const list = screen.getByText('Список');
    const start = { identifier: 1, clientX: 100, clientY: 260 };
    const gesture = (target: HTMLElement, x: number, y: number, scroll: boolean) => {
      input.focus();
      Object.defineProperty(document.documentElement, 'scrollTop', { configurable: true, value: 0 });
      fireEvent.touchStart(target, { touches: [start] });
      const end = { ...start, clientX: x, clientY: y };
      fireEvent.touchMove(target, { touches: [end] });
      if (scroll) Object.defineProperty(document.documentElement, 'scrollTop', { configurable: true, value: 90 });
      fireEvent.touchEnd(target, { changedTouches: [end], touches: [] });
    };
    gesture(list, 10, 250, true);
    expect(input).toHaveFocus();
    gesture(input, 100, 100, true);
    expect(input).toHaveFocus();
    gesture(screen.getByText('Раскрываемый блок'), 100, 100, true);
    expect(input).toHaveFocus();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    try {
      gesture(list, 100, 100, true);
      expect(input).toHaveFocus();
      dialog.hidden = true;
      gesture(list, 100, 100, true);
      expect(input).not.toHaveFocus();
    } finally { dialog.remove(); }
    gesture(list, 100, 100, false);
    expect(input).toHaveFocus();
    (input as HTMLInputElement).setSelectionRange(0, 2);
    gesture(list, 100, 100, true);
    expect(input).toHaveFocus();
    (input as HTMLInputElement).setSelectionRange(2, 2);
    gesture(list, 100, 100, true);
    expect(input).not.toHaveFocus();
    expect(input).toHaveValue('текст');
    Reflect.deleteProperty(document.documentElement, 'scrollTop');
  });
});

const currentTab = () => screen.getByRole('navigation').querySelector('[aria-current="page"]')?.textContent;
const swipe = (target: HTMLElement, startX: number, endX: number, endY = 220) => {
  const start = { identifier: 12, clientX: startX, clientY: 220 };
  const end = { ...start, clientX: endX, clientY: endY };
  fireEvent.touchStart(target, { touches: [start] });
  fireEvent.touchMove(target, { touches: [end] });
  fireEvent.touchEnd(target, { changedTouches: [end], touches: [] });
};

it('M5/M7: оба направления, без циклического перехода; сохраняется открытый экран', () => {
  const { selectionChanged } = setup();
  fireEvent.click(screen.getByRole('button', { name: 'Открыть' }));
  swipe(screen.getByText('Список'), 90, 220);
  expect(currentTab()).toBe('А');
  swipe(screen.getByText('Список'), 250, 100);
  expect(currentTab()).toBe('Б');
  swipe(screen.getByText('Список'), 250, 100);
  expect(currentTab()).toBe('В');
  swipe(screen.getByText('Список'), 250, 100);
  expect(currentTab()).toBe('В');
  swipe(screen.getByText('Список'), 100, 250);
  swipe(screen.getByText('Список'), 100, 250);
  expect(currentTab()).toBe('А');
  expect(screen.getByText('details')).toBeInTheDocument();
  expect(selectionChanged).toHaveBeenCalledTimes(4);
});

it('M5/M6: исключает короткий, вертикальный, системный край, форму, карусель, модалку и черновик', () => {
  const { selectionChanged } = setup();
  const list = screen.getByText('Список');
  swipe(list, 250, 230);
  swipe(list, 250, 220, 50);
  swipe(list, 380, 120);
  swipe(screen.getByText('Карусель'), 250, 100);
  const nested = screen.getByText('Широкий блок');
  Object.defineProperties(nested.parentElement!, { scrollWidth: { value: 700 }, clientWidth: { value: 270 } });
  swipe(nested, 250, 100);
  swipe(screen.getByText('Форма'), 250, 100);
  swipe(screen.getByText('Раскрываемый блок'), 250, 100);
  swipe(screen.getByRole('textbox'), 250, 100);
  const token = Symbol();
  dirtyGuard.set(token, true);
  try { swipe(list, 250, 100); } finally { dirtyGuard.set(token, false); }
  const modal = document.createElement('div');
  modal.setAttribute('role', 'dialog');
  document.body.appendChild(modal);
  try { swipe(list, 250, 100); } finally { modal.remove(); }
  expect(currentTab()).toBe('А');
  expect(selectionChanged).not.toHaveBeenCalled();
  modal.hidden = true;
  document.body.appendChild(modal);
  try {
    swipe(list, 250, 100);
    expect(currentTab()).toBe('Б');
  } finally { modal.remove(); }
});

it.each([false, true])('M7: переход и настройка reduced motion (%s)', reduced => {
  const animate = vi.fn().mockReturnValue({ cancel: vi.fn() });
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  try {
    setup(reduced);
    expect(animate).not.toHaveBeenCalled();
    swipe(screen.getByText('Список'), 250, 100);
    swipe(screen.getByText('Список'), 100, 250);
    expect(animate).toHaveBeenCalledTimes(reduced ? 0 : 2);
  } finally { Reflect.deleteProperty(HTMLElement.prototype, 'animate'); }
});
