import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NavProvider, backStack, dirtyGuard, useActiveRoot, useNav } from '../nav';
import { BackNav } from './nav';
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
  const [preview, setPreview] = useState(false);
  return <main>
    <button onClick={() => nav.push('details')}>Открыть</button>
    <button onClick={() => setPreview(true)}>Предпросмотр</button>
    {preview && <section><BackNav onBack={() => setPreview(false)} /><p>Снимок</p></section>}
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

it('M5/M7: оба направления на корне, без циклического перехода', () => {
  const { selectionChanged } = setup();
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
  expect(selectionChanged).toHaveBeenCalledTimes(4);
});

it.each([
  { opener: 'Открыть', detail: 'details' },
  { opener: 'Предпросмотр', detail: 'Снимок' },
])('вложенный экран: $opener, жест сохраняет экран, а «Назад» возвращает на корень', ({ opener, detail }) => {
  const { selectionChanged } = setup();
  fireEvent.click(screen.getByRole('button', { name: 'Б' }));
  selectionChanged.mockClear();
  const stack = backStack();
  const originalSize = stack.size();
  fireEvent.click(screen.getByRole('button', { name: opener }));
  expect(stack.size()).toBe(originalSize + 1);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'мой черновик' } });
  const list = screen.getByText('Список');
  swipe(list, 250, 100);
  swipe(list, 100, 250);
  expect(currentTab()).toBe('Б');
  expect(screen.getByText(detail)).toBeInTheDocument();
  expect(selectionChanged).not.toHaveBeenCalled();
  expect(stack.size()).toBe(originalSize + 1);
  act(() => { expect(stack.invoke()).toBe(true); });
  expect(stack.size()).toBe(originalSize);
  expect(screen.queryByText(detail)).toBeNull();
  expect(input).toHaveValue('мой черновик');
  swipe(list, 250, 100);
  expect(currentTab()).toBe('В');
});

it('вкладка не меняется, если обычный BackNav появился до окончания корневого жеста', () => {
  const { selectionChanged } = setup();
  const list = screen.getByText('Список');
  const start = { identifier: 12, clientX: 250, clientY: 220 };
  const end = { ...start, clientX: 100 };
  fireEvent.touchStart(list, { touches: [start] });
  fireEvent.touchMove(list, { touches: [end] });
  fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
  fireEvent.touchEnd(list, { changedTouches: [end], touches: [] });
  expect(currentTab()).toBe('А');
  expect(screen.getByText('Снимок')).toBeInTheDocument();
  expect(selectionChanged).not.toHaveBeenCalled();
  act(() => { expect(backStack().invoke()).toBe(true); });
  expect(screen.queryByText('Снимок')).toBeNull();
});

it('M5/M6: исключает короткий, вертикальный, системный край, форму, карусель, модалку и черновик', () => {
  const { selectionChanged } = setup();
  const list = screen.getByText('Список');
  swipe(list, 250, 230);
  swipe(list, 250, 220, 50);
  swipe(list, 380, 120);
  // Левый край в средней вкладке: иначе жест вправо мог бы переключить на «А».
  fireEvent.click(screen.getByRole('button', { name: 'Б' }));
  swipe(list, 10, 170);
  expect(currentTab()).toBe('Б');
  fireEvent.click(screen.getByRole('button', { name: 'А' }));
  selectionChanged.mockClear();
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

describe('#1328: поле с клавиатурой на телефоне', () => {
  it('меню снизу помечается is-typing только пока фокус в текстовом поле экрана', async () => {
    setup();
    const nav = screen.getByRole('navigation');
    const input = screen.getByRole('textbox');
    expect(nav).not.toHaveClass('is-typing');
    act(() => { input.focus(); });
    expect(nav).toHaveClass('is-typing');
    await act(async () => { input.blur(); await Promise.resolve(); });
    expect(nav).not.toHaveClass('is-typing');
    // Флажок клавиатуру не открывает: меню остается.
    const box = document.createElement('input');
    box.type = 'checkbox';
    screen.getByText('Список').appendChild(box);
    act(() => { box.focus(); });
    expect(nav).not.toHaveClass('is-typing');
    // Поле вне экрана вкладок (например, в отдельном окне) меню не прячет.
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    try {
      act(() => { outside.focus(); });
      expect(nav).not.toHaveClass('is-typing');
    } finally { outside.remove(); }
  });

  it.each(['date', 'time', 'datetime-local', 'month', 'week', 'radio', 'file', 'range'])('поле %s не открывает текстовую клавиатуру: меню остается', type => {
    setup();
    const field = document.createElement('input');
    field.type = type;
    screen.getByText('Список').appendChild(field);
    act(() => { field.focus(); });
    expect(field).toHaveFocus();
    expect(screen.getByRole('navigation')).not.toHaveClass('is-typing');
  });

  it('касание рядом с полем (ручки выделения, лупа) не снимает фокус и не меняет текст, дальний жест снимает', () => {
    setup();
    const input = screen.getByRole('textbox') as HTMLInputElement;
    const list = screen.getByText('Список');
    const rect = vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({ left: 20, right: 370, top: 300, bottom: 344, width: 350, height: 44, x: 20, y: 300, toJSON: () => ({}) } as DOMRect);
    const gesture = (startY: number) => {
      act(() => { input.focus(); });
      Object.defineProperty(document.documentElement, 'scrollTop', { configurable: true, value: 0 });
      const start = { identifier: 3, clientX: 100, clientY: startY };
      const end = { ...start, clientY: startY - 150 };
      fireEvent.touchStart(list, { touches: [start] });
      fireEvent.touchMove(list, { touches: [end] });
      Object.defineProperty(document.documentElement, 'scrollTop', { configurable: true, value: 90 });
      fireEvent.touchEnd(list, { changedTouches: [end], touches: [] });
    };
    try {
      gesture(360);
      expect(input).toHaveFocus();
      gesture(290);
      expect(input).toHaveFocus();
      gesture(500);
      expect(input).not.toHaveFocus();
      expect(input).toHaveValue('текст');
    } finally {
      rect.mockRestore();
      Reflect.deleteProperty(document.documentElement, 'scrollTop');
    }
  });
});
