import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLangForTests } from '../i18n';
import CoachTouchline, { type SlotCheck } from './CoachTouchline';

// Условия приемки: docs/COACH_TOUCHLINE_ACCEPTANCE.md
const slot = { name: 'U9', day: '2026-12-10', time: '09:00', total: 10 };
const plan = { format: 'touchline.plan/1', team: 'U9', date: slot.day, time: slot.time, players: 10, title: 'Тема: пас', blocks: [{ name: 'Квадрат', rules: 'Два касания', min: 10 }] };
const planFile = (change: object = {}) => { const text = JSON.stringify({ ...plan, ...change }); return Object.assign(new File([text], 'plan.json'), { text: async () => text }); };
const pick = (file: File) => fireEvent.change(screen.getByLabelText('Файл плана из Touchline'), { target: { files: [file] } });
const show = (check: () => Promise<SlotCheck> = async () => ({ slot })) => render(<CoachTouchline initial={slot} check={check} onBack={() => {}} />);
const telegram = () => vi.stubGlobal('Telegram', { WebApp: { initData: 'signed', themeParams: {}, ready() {}, expand() {} } });
const sharing = (share: unknown, ok = true) => {
  Object.defineProperty(navigator, 'canShare', { value: () => ok, configurable: true });
  Object.defineProperty(navigator, 'share', { value: share, configurable: true });
};

let click: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  URL.createObjectURL = vi.fn(() => 'blob:session');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  click.mockRestore();
  vi.unstubAllGlobals();
  setLangForTests(null);
  Reflect.deleteProperty(navigator, 'canShare');
  Reflect.deleteProperty(navigator, 'share');
});

describe('передача занятия', () => {
  it('Т4: в браузере файл скачивается после сверки занятия', async () => {
    const check = vi.fn(async () => ({ slot }));
    show(check);
    fireEvent.click(screen.getByRole('button', { name: 'Скачать файл занятия' }));
    expect(await screen.findByText('Файл занятия скачан.')).toBeInTheDocument();
    expect(check).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('Т4: измененное занятие и сбой сети файл не отдают', async () => {
    let answer: SlotCheck = { error: 'changed' };
    show(async () => answer);
    fireEvent.click(screen.getByRole('button', { name: 'Скачать файл занятия' }));
    expect(await screen.findByText('Занятие изменилось или больше недоступно')).toBeInTheDocument();
    answer = { error: 'failed' };
    fireEvent.click(screen.getByRole('button', { name: 'Скачать файл занятия' }));
    expect(await screen.findByText('Не удалось загрузить этот раздел')).toBeInTheDocument();
    expect(click).not.toHaveBeenCalled();
  });

  it('Т4: ответ сверки после ухода с экрана файл не отдает', async () => {
    let release!: (v: SlotCheck) => void;
    const { unmount } = show(() => new Promise(done => { release = done; }));
    fireEvent.click(screen.getByRole('button', { name: 'Скачать файл занятия' }));
    unmount();
    await act(async () => release({ slot }));
    expect(click).not.toHaveBeenCalled();
  });

  it('Т4: состав изменился: файл с новым числом, открытый план сброшен', async () => {
    show(async () => ({ slot: { ...slot, total: 11 } }));
    pick(planFile());
    await screen.findByText('Тема: пас');
    fireEvent.click(screen.getByRole('button', { name: 'Скачать файл занятия' }));
    expect(await screen.findByText(/Игроков: 11/)).toBeInTheDocument();
    expect(screen.queryByText('Тема: пас')).toBeNull();
  });

  it('Т5: в Telegram файл уходит через «Поделиться», окно на файл не уводится', async () => {
    telegram();
    const share = vi.fn(async (_: { files: File[] }) => undefined);
    sharing(share);
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Передать файл занятия' }));
    expect(await screen.findByText('Файл передан в меню «Поделиться».')).toBeInTheDocument();
    expect(share.mock.calls[0][0].files[0].name).toBe('coach-2026-12-10.json');
    expect(click).not.toHaveBeenCalled();
  });

  it('Т5: «Поделиться» не открылось после ожидания: второе нажатие идет без новой сверки, отмена не ошибка', async () => {
    telegram();
    const share = vi.fn().mockRejectedValueOnce(new DOMException('gesture', 'NotAllowedError')).mockRejectedValueOnce(new DOMException('cancel', 'AbortError'));
    sharing(share);
    const check = vi.fn(async () => ({ slot }));
    show(check);
    fireEvent.click(screen.getByRole('button', { name: 'Передать файл занятия' }));
    expect(await screen.findByText('Файл готов. Нажмите «Передать файл занятия» еще раз.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Передать файл занятия' }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Передать файл занятия' })).toBeEnabled());
    expect(check).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Т5: Telegram без передачи файлов: понятный текст, сервер не спрашиваем', () => {
    telegram();
    const check = vi.fn(async () => ({ slot }));
    show(check);
    fireEvent.click(screen.getByRole('button', { name: 'Передать файл занятия' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Откройте приложение в браузере');
    expect(check).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });
});

describe('вернувшийся план', () => {
  it('Т6: план показан текстом; чужой и поврежденный файл дают разные объяснения и убирают прежний план', async () => {
    show();
    pick(planFile({ blocks: [{ name: 'Квадрат', rules: '<img src=x>', min: 10 }] }));
    expect(await screen.findByText('Тема: пас')).toBeInTheDocument();
    expect(screen.getByText('Квадрат · 10 мин')).toBeInTheDocument();
    expect(screen.getByText('<img src=x>')).toBeInTheDocument();
    pick(planFile({ team: 'U10' }));
    expect(await screen.findByText(/для другого занятия/)).toBeInTheDocument();
    expect(screen.queryByText('Тема: пас')).toBeNull();
    pick(planFile({ format: 'x' }));
    expect(await screen.findByText(/Это не план Touchline/)).toBeInTheDocument();
  });

  it('Т6: файл больше 512 КБ не читается', async () => {
    show();
    const big = planFile();
    Object.defineProperty(big, 'size', { value: 512_001 });
    pick(big);
    expect(await screen.findByText(/Это не план Touchline/)).toBeInTheDocument();
  });

  it('Т6: если выбрали второй файл, поздний ответ первого его не заменяет', async () => {
    show();
    let release!: (v: string) => void;
    pick(Object.assign(new File(['x'], 'a.json'), { text: () => new Promise<string>(done => { release = done; }) }));
    pick(planFile({ title: 'Второй' }));
    await screen.findByText('Второй');
    await act(async () => release(JSON.stringify(plan)));
    expect(screen.getByText('Второй')).toBeInTheDocument();
    expect(screen.queryByText('Тема: пас')).toBeNull();
  });
});

it('Т8: экран на английском и грузинском без русского текста', () => {
  for (const l of ['en', 'ka'] as const) {
    setLangForTests(l);
    const { container, unmount } = show();
    expect(container.textContent).not.toMatch(/[\u0400-\u04FF]/);
    unmount();
  }
});
