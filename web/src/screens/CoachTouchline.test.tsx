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

  it.each([['changed', 'Занятие изменилось или больше недоступно'], ['failed', 'Не удалось сверить занятие. Проверьте связь и выберите файл еще раз.']] as const)('Т4: план открыт, новая сверка ответила %s: план убран, причина на экране, файл не отдан', async (error, text) => {
    let answer: SlotCheck = { slot };
    show(async () => answer);
    pick(planFile());
    await screen.findByText('Тема: пас');
    answer = { error };
    fireEvent.click(screen.getByRole('button', { name: 'Скачать файл занятия' }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByText('Тема: пас')).toBeNull();
    expect(click).not.toHaveBeenCalled();
    answer = { slot };
    pick(planFile());
    expect(await screen.findByText('Тема: пас')).toBeInTheDocument();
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
    let total = 10;
    show(async () => ({ slot: { ...slot, total } }));
    pick(planFile());
    await screen.findByText('Тема: пас');
    total = 11;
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

  const gesture = () => new DOMException('gesture', 'NotAllowedError');
  const sendButton = () => screen.getByRole('button', { name: 'Передать файл занятия' });
  const players = async (share: ReturnType<typeof vi.fn>, call: number) => {
    const file = share.mock.calls[call][0].files[0] as File;
    const text = await new Promise<string>(done => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(file); });
    return JSON.parse(text).players;
  };

  it('Т5: «Поделиться» не открылось после ожидания: проверенный файл отдается одним отдельным нажатием, дальше снова сверка', async () => {
    telegram();
    const share = vi.fn().mockRejectedValueOnce(gesture()).mockRejectedValueOnce(new DOMException('cancel', 'AbortError')).mockResolvedValue(undefined);
    sharing(share);
    let total = 10;
    const check = vi.fn(async () => ({ slot: { ...slot, total } }));
    show(check);
    fireEvent.click(sendButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Поделиться проверенным файлом' }));
    expect(share).toHaveBeenCalledTimes(2); // без ожидания: меню открывается в самом касании
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(check).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    total = 11;
    fireEvent.click(sendButton());
    expect(await screen.findByText('Файл передан в меню «Поделиться».')).toBeInTheDocument();
    expect(check).toHaveBeenCalledTimes(2);
    expect(await players(share, 1)).toBe(10);
    expect(await players(share, 2)).toBe(11);
  });

  it.each([['AbortError'], ['DataError']])('Т4: после %s состав изменился: повтор сверяет занятие и отдает новый файл', async name => {
    telegram();
    const share = vi.fn().mockRejectedValueOnce(new DOMException('x', name)).mockResolvedValue(undefined);
    sharing(share);
    let total = 10;
    show(async () => ({ slot: { ...slot, total } }));
    fireEvent.click(sendButton());
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(sendButton()).toBeEnabled());
    if (name === 'AbortError') expect(screen.queryByRole('alert')).toBeNull();
    else expect(screen.getByRole('alert')).toHaveTextContent('Не удалось передать файл');
    total = 13;
    fireEvent.click(sendButton());
    await screen.findByText('Файл передан в меню «Поделиться».');
    expect(await players(share, 1)).toBe(13);
  });

  it('Т4: после отмены «Поделиться» занятие отменили: прежний файл не отдается', async () => {
    telegram();
    const share = vi.fn().mockRejectedValue(new DOMException('x', 'AbortError'));
    sharing(share);
    let answer: SlotCheck = { slot };
    show(async () => answer);
    fireEvent.click(sendButton());
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(sendButton()).toBeEnabled());
    answer = { error: 'changed' };
    fireEvent.click(sendButton());
    expect(await screen.findByText('Занятие изменилось или больше недоступно')).toBeInTheDocument();
    expect(share).toHaveBeenCalledTimes(1);
  });

  it('Т4: проверенный файл ждет нажатия 15 секунд, потом нужна новая сверка', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      telegram();
      const share = vi.fn().mockRejectedValueOnce(gesture()).mockResolvedValue(undefined);
      sharing(share);
      const check = vi.fn(async () => ({ slot }));
      show(check);
      fireEvent.click(sendButton());
      await screen.findByRole('button', { name: 'Поделиться проверенным файлом' });
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      fireEvent.click(sendButton());
      await screen.findByText('Файл передан в меню «Поделиться».');
      expect(check).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });

  it('Т5: «Поделиться» запрещено и в самом касании: предлагаем браузер, а не бесконечный повтор', async () => {
    telegram();
    sharing(vi.fn().mockRejectedValue(gesture()));
    show();
    fireEvent.click(sendButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Поделиться проверенным файлом' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Откройте приложение в браузере');
    expect(sendButton()).toBeEnabled();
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

  it('Т9: пока экран открыт, состав изменился: старый план отклонен, план на новый состав показан', async () => {
    show(async () => ({ slot: { ...slot, total: 13 } }));
    pick(planFile());
    expect(await screen.findByText(/для другого занятия/)).toBeInTheDocument();
    expect(screen.queryByText('Тема: пас')).toBeNull();
    expect(screen.getByText(/Игроков: 13/)).toBeInTheDocument();
    pick(planFile({ players: 13 }));
    expect(await screen.findByText('Тема: пас')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Т9: группу переименовали: план со старым названием отклонен, с новым показан', async () => {
    show(async () => ({ slot: { ...slot, name: 'U9 Красные' } }));
    pick(planFile());
    expect(await screen.findByText(/для другого занятия/)).toBeInTheDocument();
    pick(planFile({ team: 'U9 Красные' }));
    expect(await screen.findByText('Тема: пас')).toBeInTheDocument();
  });

  it('Т9: занятие отменили или сверка не удалась: план не показан, причина на экране', async () => {
    let answer: () => Promise<SlotCheck> = async () => ({ error: 'changed' });
    show(() => answer());
    pick(planFile());
    expect(await screen.findByText('Занятие изменилось или больше недоступно')).toBeInTheDocument();
    for (const failed of [async () => ({ error: 'failed' as const }), async () => { throw new Error('offline'); }]) {
      answer = failed;
      pick(planFile());
      expect(await screen.findByText('Не удалось сверить занятие. Проверьте связь и выберите файл еще раз.')).toBeInTheDocument();
      expect(screen.queryByText('Тема: пас')).toBeNull();
    }
  });

  it('Т9: поздняя сверка первого файла не заменяет второй, файл занятия в это время не передать', async () => {
    const waits: ((v: SlotCheck) => void)[] = [];
    show(() => new Promise(done => { waits.push(done); }));
    pick(planFile());
    await waitFor(() => expect(waits).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Скачать файл занятия' })).toBeDisabled();
    pick(planFile({ title: 'Второй', players: 11 }));
    await waitFor(() => expect(waits).toHaveLength(2));
    await act(async () => waits[1]({ slot: { ...slot, total: 11 } }));
    expect(screen.getByText('Второй')).toBeInTheDocument();
    await act(async () => waits[0]({ slot }));
    expect(screen.getByText('Второй')).toBeInTheDocument();
    expect(screen.getByText(/Игроков: 11/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Скачать файл занятия' })).toBeEnabled();
  });

  it('Т9: смена клуба во время сверки (ответа нет): план не показан', async () => {
    show(async () => null);
    pick(planFile());
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(screen.queryByText('Тема: пас')).toBeNull();
  });

  it('Т6: поврежденный файл сервер не спрашивает', async () => {
    const check = vi.fn(async () => ({ slot }));
    show(check);
    pick(planFile({ format: 'x' }));
    expect(await screen.findByText(/Это не план Touchline/)).toBeInTheDocument();
    expect(check).not.toHaveBeenCalled();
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
