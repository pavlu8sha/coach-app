import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { NavProvider, NavRoot, dirtyGuard, useNav, useSubEntry } from '../nav';
import { backStack } from '../nav/backStack';
import type { FamilyView, LibraryTask, QueueItem } from '../lib/homework';
import * as lib from '../lib/homework';
import ChildHome from './ChildHome';
import Home from './Home';
import HomeworkFamily from './HomeworkFamily';
import HomeworkStaff from './HomeworkStaff';

// Условия: docs/HOMEWORK_ACCEPTANCE.md
const task = (o: object) => ({ id: 't1', skill: 'dribbling', level: 1, title: 'Восьмерка', difficulty: 1, points: 2, assigned: false, due_on: null, open: true, archived: false, description: 'Веди мяч', criteria: 'Обе ноги', video_url: 'https://youtu.be/dQw4w9WgXcQ', ...o });
const family = (o: Partial<FamilyView> = {}): FamilyView => ({ enabled: true, name: 'Иванов Иван', active: true, consent: true, can_consent: true, can_submit: true, my_consent: true, tasks: [task({})], history: [], ...o });
const sub = (o: object) => ({ id: 's1', task_id: 't1', status: 'pending' as const, submitted_at: '2026-12-20T21:30:00Z', reviewed_at: null, stars: null, comment: null, points: null, has_video: true, ...o });

function Host({ children }: { children: (nav: ReturnType<typeof useNav>) => React.ReactNode }) {
  const nav = useNav();
  return <>{useSubEntry('hw.host') ? children(nav) : <button onClick={() => nav.push('hw.host')}>открыть</button>}</>;
}
const open = (children: (nav: ReturnType<typeof useNav>) => React.ReactNode) => {
  const r = render(<NavProvider initial="home"><NavRoot root="home"><Host>{children}</Host></NavRoot></NavProvider>);
  fireEvent.click(screen.getByText('открыть'));
  return r;
};
const openFamily = (pid = 'p1') => open(nav => <HomeworkFamily playerId={pid} onBack={() => nav.back()} />);
const video = (size = 5) => { const f = new File(['12345'], 'a.mp4', { type: 'video/mp4' }); if (size !== 5) Object.defineProperty(f, 'size', { value: size }); return f; };

describe('семья: список и вход', () => {
  it('назначенное с ближним сроком первым; закрытое не открывается; уровень и статус видны', async () => {
    fake.rpc.homework_player = () => family({
      tasks: [task({}), task({ id: 't2', level: 2, title: 'Змейка', open: false }), task({ id: 't3', skill: 'passing', title: 'Стенка', assigned: true, due_on: '2026-12-30' }), task({ id: 't4', skill: 'shooting', title: 'Удар', assigned: true, due_on: '2026-12-25' })],
      history: [sub({ status: 'accepted', stars: 2 })],
    });
    openFamily();
    const coach = (await screen.findByRole('heading', { name: 'От тренера' })).closest('section')!;
    expect(within(coach).getAllByRole('button').map(b => b.querySelector('.ks-row-title')?.textContent)).toEqual(['Удар', 'Стенка']);
    expect(screen.getByText('Змейка').closest('button')).toBeNull();
    expect(screen.getByText('Закрыто')).toBeInTheDocument();
    expect(screen.getByLabelText('Оценка: 2 из 3')).toHaveTextContent('★★☆');
  });
  it('ошибка с повтором, пусто и выключено различаются (Э1)', async () => {
    fake.rpc.homework_player = () => ({ error: { message: 'boom' } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    openFamily();
    expect(await screen.findByText('Не удалось загрузить задания')).toBeInTheDocument();
    expect(screen.queryByText('Заданий пока нет')).toBeNull();
    fake.rpc.homework_player = () => family({ tasks: [] });
    fireEvent.click(screen.getByText('Повторить'));
    expect(await screen.findByText('Заданий пока нет')).toBeInTheDocument();
  });
  it('системная «Назад»: из задания в список, затем закрывает раздел (Э3)', async () => {
    fake.rpc.homework_player = () => family();
    openFamily();
    fireEvent.click(await screen.findByText('Восьмерка'));
    expect(await screen.findByText('Веди мяч')).toBeInTheDocument();
    expect(screen.getByTitle('Видеоурок: Восьмерка')).toHaveAttribute('src', expect.stringContaining('youtube-nocookie.com/embed/dQw4w9WgXcQ'));
    act(() => { backStack().invoke(); });
    expect(await screen.findByRole('heading', { name: 'Домашние задания' })).toBeInTheDocument();
    act(() => { backStack().invoke(); });
    expect(await screen.findByText('открыть')).toBeInTheDocument();
  });
  it('поздний ответ по прежнему ребенку не показывается', async () => {
    const pending: Record<string, (v: unknown) => void> = {};
    fake.rpc.homework_player = ({ p }: { p: string }) => new Promise(r => { pending[p] = r; });
    const { rerender } = render(<HomeworkFamily playerId="p1" onBack={() => {}} />);
    rerender(<HomeworkFamily playerId="p2" onBack={() => {}} />);
    await waitFor(() => expect(pending.p2).toBeDefined());
    await act(async () => pending.p2(family({ name: 'Второй' })));
    await act(async () => pending.p1(family({ name: 'Первый' })));
    expect(await screen.findByText('Второй')).toBeInTheDocument();
    expect(screen.queryByText('Первый')).toBeNull();
  });
});

describe('семья: согласие (Д5)', () => {
  it('без согласия родитель видит условия, а выбора файла нет; после разрешения он появляется', async () => {
    let consent = false;
    fake.rpc.homework_player = () => family({ consent, my_consent: consent });
    fake.rpc.homework_consent_set = (a: { p_on: boolean }) => { consent = a.p_on; return null; };
    openFamily();
    fireEvent.click(await screen.findByText('Восьмерка'));
    expect(await screen.findByText('Клуб нигде не публикует эти видео.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Снять или выбрать видео')).toBeNull();
    fireEvent.click(screen.getByText('Разрешаю отправлять видео тренеру'));
    expect(await screen.findByLabelText('Снять или выбрать видео')).toBeInTheDocument();
    expect(fake.rpcCalls('homework_consent_set')).toEqual([{ p: 'p1', p_on: true, p_version: 'v1' }]);
  });
  it('ребенок разрешить не может: ему показано, что нужен родитель', async () => {
    fake.rpc.homework_player = () => family({ consent: false, can_consent: false });
    openFamily();
    expect(await screen.findByText(/попросите родителя/)).toBeInTheDocument();
    expect(screen.queryByText('Разрешаю отправлять видео тренеру')).toBeNull();
  });
  it('ребенок видит разрешение и его отзыв с другого телефона без выхода из задания', async () => {
    let consent = false;
    fake.rpc.homework_player = () => family({ consent, can_consent: false, my_consent: null });
    const send = vi.spyOn(lib, 'sendVideo').mockResolvedValue(undefined);
    openFamily();
    fireEvent.click(await screen.findByText('Восьмерка'));
    expect(await screen.findByText(/попросите родителя/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Снять или выбрать видео')).toBeNull();
    expect(screen.queryByText('Разрешаю отправлять видео тренеру')).toBeNull();
    consent = true;
    fireEvent.click(screen.getByRole('button', { name: 'Обновить' }));
    const input = await screen.findByLabelText('Снять или выбрать видео');
    fireEvent.change(input, { target: { files: [video()] } });
    expect(screen.getByText(/Выбрано: a.mp4/)).toBeInTheDocument();
    // Return to the visible app after the parent has withdrawn permission on another phone.
    consent = false;
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    try {
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await waitFor(() => expect(screen.queryByLabelText('Выбрать другое')).toBeNull());
      expect(await screen.findByText(/попросите родителя/)).toBeInTheDocument();
      expect(screen.queryByText('Отправить тренеру')).toBeNull();
      expect(screen.getByRole('heading', { name: 'Восьмерка' })).toBeInTheDocument();
      expect(send).not.toHaveBeenCalled();
      expect(fake.rpcCalls('homework_consent_set')).toEqual([]);
    } finally { hidden.mockRestore(); }
  });
  it('если при обновлении разрешение отозвано, незавершенная детская отправка останавливается', async () => {
    let consent = true;
    fake.rpc.homework_player = () => family({ consent, can_consent: false, my_consent: null });
    let signal: AbortSignal | undefined;
    vi.spyOn(lib, 'sendVideo').mockImplementation(o => {
      signal = o.signal;
      o.onProgress(40);
      return new Promise<void>((_, reject) => {
        o.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    });
    openFamily();
    fireEvent.click(await screen.findByText('Восьмерка'));
    fireEvent.change(await screen.findByLabelText('Снять или выбрать видео'), { target: { files: [video()] } });
    fireEvent.click(screen.getByText('Отправить тренеру'));
    expect(await screen.findByText(/Отправляю: 40%/)).toBeInTheDocument();
    consent = false;
    fireEvent.click(screen.getByRole('button', { name: 'Обновить' }));
    expect(await screen.findByText(/попросите родителя/)).toBeInTheDocument();
    await waitFor(() => expect(signal?.aborted).toBe(true));
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByText('На проверке')).toBeNull();
    expect(fake.rpcCalls('homework_consent_set')).toEqual([]);
  });
  it('обычное обновление сохраняет выбранный файл, пока статус не меняется', async () => {
    fake.rpc.homework_player = () => family({ can_consent: false, my_consent: null });
    openFamily();
    fireEvent.click(await screen.findByText('Восьмерка'));
    fireEvent.change(await screen.findByLabelText('Снять или выбрать видео'), { target: { files: [video()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Обновить' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Обновить' })).not.toBeDisabled());
    expect(screen.getByText(/Выбрано: a.mp4/)).toBeInTheDocument();
    expect(screen.getByText('Отправить тренеру')).toBeInTheDocument();
  });
  it('отзыв спрашивает подтверждение; «Отмена» ничего не вызывает', async () => {
    fake.rpc.homework_player = () => family();
    fake.rpc.homework_consent_set = () => null;
    openFamily();
    fireEvent.click(await screen.findByText('Отозвать разрешение'));
    fireEvent.click(await screen.findByText('Отмена'));
    expect(fake.rpcCalls('homework_consent_set')).toEqual([]);
    fireEvent.click(screen.getByText('Отозвать разрешение'));
    fireEvent.click(await screen.findByText('Отозвать и удалить видео'));
    await waitFor(() => expect(fake.rpcCalls('homework_consent_set')).toEqual([{ p: 'p1', p_on: false, p_version: 'v1' }]));
  });
  it('другой родитель отозвал: причина названа, повторного «Разрешаю» нет', async () => {
    fake.rpc.homework_player = () => family({ consent: false, my_consent: true });
    openFamily();
    expect(await screen.findByText(/другой родитель отозвал/)).toBeInTheDocument();
    expect(screen.queryByText('Разрешаю отправлять видео тренеру')).toBeNull();
    expect(screen.getByText('Отозвать разрешение')).toBeInTheDocument();
  });
  it('раздел выключен: разрешение и видео можно отозвать, заданий и нового разрешения нет (Д6)', async () => {
    const history = [{ id: 's9', task_id: 'x', status: 'pending' as const, submitted_at: '2026-12-20T10:00:00Z', reviewed_at: null, stars: null, comment: null, points: null, has_video: true }];
    fake.rpc.homework_player = () => family({ enabled: false, tasks: [], history });
    fake.rpc.homework_withdraw = () => null;
    openFamily();
    expect(await screen.findByText('Раздел сейчас выключен')).toBeInTheDocument();
    expect(screen.getByText('Отозвать разрешение')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Отозвать видео'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByText('Отозвать видео'));
    await waitFor(() => expect(fake.rpcCalls('homework_withdraw')).toEqual([{ p_id: 's9' }]));
  });
  it('раздел выключен: второй родитель, который не отвечал, тоже может отозвать; ребенок нет', async () => {
    fake.rpc.homework_player = () => family({ enabled: false, consent: true, my_consent: null, tasks: [], history: [] });
    const a = openFamily();
    expect(await screen.findByText('Отозвать разрешение')).toBeInTheDocument();
    a.unmount();
    fake.rpc.homework_player = () => family({ enabled: false, consent: true, my_consent: null, can_consent: false, tasks: [], history: [] });
    openFamily();
    expect(await screen.findByText('Раздел сейчас выключен')).toBeInTheDocument();
    expect(screen.queryByText('Отозвать разрешение')).toBeNull();
  });
  it('раздел выключен и отзывать нечего: разрешение не предлагается', async () => {
    fake.rpc.homework_player = () => family({ enabled: false, consent: false, my_consent: null, tasks: [], history: [] });
    openFamily();
    expect(await screen.findByText('Раздел сейчас выключен')).toBeInTheDocument();
    expect(screen.queryByText('Разрешаю отправлять видео тренеру')).toBeNull();
  });
});

describe('семья: отправка (Э2)', () => {
  const openTask = async () => { openFamily(); fireEvent.click(await screen.findByText('Восьмерка')); return screen.findByLabelText('Снять или выбрать видео'); };
  it('ребенок видит подтвержденные лимиты в списке и в форме отправки независимо от текста согласия', async () => {
    fake.rpc.homework_player = () => family({ can_consent: false, my_consent: null });
    openFamily();
    expect(await screen.findByText(/До 50 МБ на видео.*3 видео на проверке/)).toBeInTheDocument();
    expect(screen.getByText(/Через 30 дней после проверки.*60 дней/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Восьмерка'));
    expect(await screen.findByText(/До 50 МБ на видео.*3 видео на проверке/)).toBeInTheDocument();
  });
  it('родитель видит английский перевод лимитов и срока хранения', async () => {
    localStorage.setItem('ks.lang', 'en');
    fake.rpc.homework_player = () => family();
    openFamily();
    expect(await screen.findByText(/Up to 50 MB per video.*3 videos awaiting review/)).toBeInTheDocument();
    expect(screen.getByText(/30 days after review.*60 days/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Восьмерка'));
    expect(await screen.findByText(/Up to 50 MB per video.*3 videos awaiting review/)).toBeInTheDocument();
    expect(screen.getByLabelText('Record or choose a video')).toBeInTheDocument();
  });
  it.each([
    ['http 503', 'Видео временно недоступны'],
    ['http 507', 'Сейчас недостаточно места для видео'],
    ['too many videos', 'не больше 3 видео одновременно'],
    ['storage full', 'недостаточно места для видео'],
  ])('понятная ошибка %s сохраняет выбранный ролик и не показывает успешную отправку', async (reason, message) => {
    fake.rpc.homework_player = () => family();
    const send = vi.spyOn(lib, 'sendVideo').mockRejectedValue(new Error(reason));
    fireEvent.change(await openTask(), { target: { files: [video()] } });
    fireEvent.click(await screen.findByText('Отправить тренеру'));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByText(/Выбрано: a.mp4/)).toBeInTheDocument();
    expect(screen.queryByText('На проверке')).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['http 503', 'Videos are temporarily unavailable'],
    ['http 507', 'There is not enough room for videos right now'],
  ])('английская форма показывает понятную ошибку %s', async (reason, message) => {
    localStorage.setItem('ks.lang', 'en');
    fake.rpc.homework_player = () => family();
    vi.spyOn(lib, 'sendVideo').mockRejectedValue(new Error(reason));
    openFamily();
    fireEvent.click(await screen.findByText('Восьмерка'));
    fireEvent.change(await screen.findByLabelText('Record or choose a video'), { target: { files: [video()] } });
    fireEvent.click(await screen.findByText('Send to coach'));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByText(/Selected: a.mp4/)).toBeInTheDocument();
  });
  it('большой файл отклоняется сразу, отправки нет', async () => {
    fake.rpc.homework_player = () => family();
    const send = vi.spyOn(lib, 'sendVideo');
    fireEvent.change(await openTask(), { target: { files: [video(52428801)] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('больше 50 МБ');
    expect(screen.queryByText('Отправить тренеру')).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
  it('процент виден, уход требует подтверждения; ошибка оставляет файл; после успеха статус «На проверке»', async () => {
    let history: ReturnType<typeof sub>[] = [];
    fake.rpc.homework_player = () => family({ history });
    let end!: { ok: () => void; bad: (e: Error) => void };
    vi.spyOn(lib, 'sendVideo').mockImplementation(o => { o.onProgress(40); return new Promise((ok, bad) => { end = { ok, bad }; }); });
    fireEvent.change(await openTask(), { target: { files: [video()] } });
    fireEvent.click(await screen.findByText('Отправить тренеру'));
    expect(await screen.findByText(/Отправляю: 40%/)).toBeInTheDocument();
    expect(dirtyGuard.isDirty()).toBe(true);
    await act(async () => end.bad(new Error('network')));
    expect(await screen.findByRole('alert')).toHaveTextContent('Нет связи');
    expect(screen.getByText(/Выбрано: a.mp4/)).toBeInTheDocument();
    await waitFor(() => expect(dirtyGuard.isDirty()).toBe(false));
    fireEvent.click(screen.getByText('Отправить еще раз'));
    await screen.findByText(/Отправляю: 40%/);
    history = [sub({})];
    await act(async () => end.ok());
    expect(await screen.findByText('На проверке')).toBeInTheDocument();
    expect(screen.queryByText('Отправить видео')).toBeNull();
    expect(screen.getByText('21.12.2026')).toBeInTheDocument(); // 21:30 UTC — уже следующий день в Тбилиси
  });
  it('на «Повторить» видны комментарий и новая отправка; удаленное видео не открыть (В8)', async () => {
    fake.rpc.homework_player = () => family({ history: [sub({ status: 'retry', comment: 'Ближе к мячу', has_video: false })] });
    openFamily();
    fireEvent.click(await screen.findByText('Восьмерка'));
    expect(await screen.findByText('Тренер: Ближе к мячу')).toBeInTheDocument();
    expect(screen.getByText('Отправить новое видео')).toBeInTheDocument();
    expect(screen.getByText('Видео больше недоступно.')).toBeInTheDocument();
    expect(screen.getByText(/Через 30 дней после проверки.*60 дней/)).toBeInTheDocument();
    expect(screen.queryByText('Смотреть видео')).toBeNull();
  });
  it('видео открывается по нажатию; битая ссылка дает понятный текст и повтор', async () => {
    fake.rpc.homework_player = () => family({ history: [sub({})] });
    const link = vi.spyOn(lib, 'videoLink').mockResolvedValue('https://x/v.mp4');
    openFamily();
    fireEvent.click(await screen.findByText('Восьмерка'));
    expect(link).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByText('Смотреть видео'));
    const v = await screen.findByLabelText('Видео ребенка');
    expect(v).toHaveAttribute('playsinline');
    fireEvent.error(v);
    expect(await screen.findByText(/Видео не открылось/)).toBeInTheDocument();
    expect(screen.getByText('Смотреть видео')).toBeInTheDocument();
  });
});

describe('входы в раздел', () => {
  const kid = { id: 'p1', name: 'Иван', group: 'U9' };
  beforeEach(() => { fake.db.match_players = []; fake.db.player_guardians = [{ user_id: 'u', players: { id: 'p1', full_name: 'Иван', groups: { name: 'U9' } } }]; });
  it('раздел выключен или миграции нет: у родителя и ребенка кнопки нет', async () => {
    fake.rpc.homework_state = () => ({ enabled: false, staff: false, admin: false, pending: null });
    const a = render(<ChildHome player={kid} />);
    expect(await screen.findByText('Иван')).toBeInTheDocument();
    await waitFor(() => expect(fake.rpcCalls('homework_state')).toHaveLength(1));
    expect(screen.queryByText('Домашние задания')).toBeNull();
    a.unmount();
    fake.rpc.homework_state = () => ({ error: { code: 'PGRST202', message: 'no function' } });
    render(<Home />);
    expect(await screen.findByLabelText('Профиль игрока: Иван')).toBeInTheDocument();
    await waitFor(() => expect(fake.rpcCalls('homework_state')).toHaveLength(2));
    expect(screen.queryByText('Домашние задания')).toBeNull();
  });
  it('выключен, но есть что отозвать: вход остается (Д6)', async () => {
    fake.rpc.homework_state = () => ({ enabled: false, keep: true, staff: false, admin: false, pending: null });
    render(<ChildHome player={kid} />);
    expect(await screen.findByText('Домашние задания')).toBeInTheDocument();
  });
  it('включен: ребенок открывает свое задание и отправляет видео после согласия родителя', async () => {
    let history: ReturnType<typeof sub>[] = [];
    fake.rpc.homework_state = () => ({ enabled: true, staff: false, admin: false, pending: null });
    fake.rpc.homework_player = () => family({ can_consent: false, my_consent: null, history });
    const send = vi.spyOn(lib, 'sendVideo').mockImplementation(async o => {
      expect(o.player).toBe('p1');
      expect(o.task).toBe('t1');
      expect(o.file.name).toBe('a.mp4');
      history = [sub({})];
    });
    render(<ChildHome player={kid} />);
    fireEvent.click(await screen.findByText('Домашние задания'));
    fireEvent.click(await screen.findByText('Восьмерка'));
    expect(screen.queryByText('Разрешаю отправлять видео тренеру')).toBeNull();
    fireEvent.change(await screen.findByLabelText('Снять или выбрать видео'), { target: { files: [video()] } });
    fireEvent.click(screen.getByText('Отправить тренеру'));
    expect(await screen.findByText('На проверке')).toBeInTheDocument();
    expect(send).toHaveBeenCalledTimes(1);
    expect(fake.rpcCalls('homework_player').every(a => a.p === 'p1')).toBe(true);
    expect(fake.rpcCalls('homework_consent_set')).toEqual([]);
  });
  it('пробный запуск: кнопка только у ребенка из выбранной группы (П6)', async () => {
    fake.db.player_guardians = [{ user_id: 'u', players: { id: 'p1', full_name: 'Иван', groups: { name: 'U9' } } }, { user_id: 'u', players: { id: 'p2', full_name: 'Олег', groups: { name: 'U11' } } }];
    fake.rpc.homework_state = () => ({ enabled: true, keep: true, players: ['p1'], staff: false, admin: false, pending: null });
    const a = render(<Home />);
    expect(await screen.findByLabelText('Домашние задания: Иван')).toBeInTheDocument();
    expect(await screen.findByLabelText('Профиль игрока: Олег')).toBeInTheDocument();
    expect(screen.queryByLabelText('Домашние задания: Олег')).toBeNull();
    a.unmount();
    render(<ChildHome player={{ ...kid, id: 'p2' }} />);
    await waitFor(() => expect(fake.rpcCalls('homework_state')).toHaveLength(2));
    expect(screen.queryByText('Домашние задания')).toBeNull();
  });
  it('включен: родитель открывает задания именно этого ребенка', async () => {
    fake.rpc.homework_state = () => ({ enabled: true, staff: false, admin: false, pending: null });
    fake.rpc.homework_player = () => family();
    render(<Home />);
    fireEvent.click(await screen.findByLabelText('Домашние задания: Иван'));
    expect(await screen.findByText('Восьмерка')).toBeInTheDocument();
    expect(fake.rpcCalls('homework_player')).toEqual([{ p: 'p1' }]);
  });
});

describe('тренер и администратор', () => {
  const item = (o: Partial<QueueItem> = {}): QueueItem => ({ id: 's1', player_id: 'p1', full_name: 'Иванов Иван', group_name: 'U9', title: 'Восьмерка', skill: 'dribbling', level: 1, criteria: 'Обе ноги', points: 2, submitted_at: '2026-12-20T10:00:00Z', attempt: 2, ...o });
  const lt = (o: Partial<LibraryTask> = {}): LibraryTask => ({ id: 't1', skill: 'dribbling', level: 1, title: 'Восьмерка', description: null, criteria: null, video_url: null, difficulty: 1, points: 2, status: 'published', can_edit: true, accepted: 0, assignments: [], ...o });
  const setup = (o: { admin?: boolean; enabled?: boolean; items?: QueueItem[]; library?: LibraryTask[]; chosen?: string[] | null } = {}) => {
    const s = { admin: false, enabled: true, items: [item()], library: [lt()], chosen: undefined as string[] | null | undefined, ...o };
    fake.rpc.homework_state = () => ({ enabled: s.enabled, staff: true, admin: s.admin, pending: s.items.length, ...(s.chosen === undefined ? {} : { groups: s.chosen, audience: `${s.enabled ? 'on' : 'off'}|${s.chosen?.join() ?? 'all'}` }) });
    fake.rpc.homework_queue = () => ({ total: s.items.length, items: s.items });
    fake.rpc.homework_library = () => s.library;
    open(nav => <HomeworkStaff groups={[{ id: 'g2', name: 'U10' }, { id: 'g1', name: 'U9' }]} onBack={() => nav.back()} />);
    return s;
  };
  const toReview = async () => { fireEvent.click(await screen.findByText('Иванов Иван')); await screen.findByText('Обе ноги'); };

  it('принять без звезд и вернуть без комментария нельзя (В3)', async () => {
    setup();
    await toReview();
    fireEvent.click(screen.getByText('Принять'));
    expect(await screen.findByRole('alert')).toHaveTextContent('от 1 до 3 звезд');
    fireEvent.click(screen.getByText('На повтор'));
    expect(await screen.findByRole('alert')).toHaveTextContent('что исправить');
    expect(fake.rpcCalls('homework_review')).toEqual([]);
  });
  it('принято: баллы показаны, решение можно отменить (В5)', async () => {
    const s = setup();
    fake.rpc.homework_review = () => { s.items = []; return { points: 2 }; };
    fake.rpc.homework_review_cancel = () => { s.items = [item()]; return null; };
    await toReview();
    fireEvent.click(screen.getByLabelText('3 из 3'));
    fireEvent.click(screen.getByText('Принять'));
    expect(await screen.findByText('Иванов Иван: принято, +2 балла')).toBeInTheDocument();
    expect(fake.rpcCalls('homework_review')).toEqual([{ p_id: 's1', p_accept: true, p_stars: 3, p_comment: null }]);
    expect(screen.getByText('Все проверено')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Отменить решение'));
    expect(await screen.findByText('Иванов Иван')).toBeInTheDocument();
    expect(screen.queryByText('Отменить решение')).toBeNull();
  });
  it('у ребенка уже три видео: отмена не проходит, решение остается, причина названа (В13)', async () => {
    const s = setup();
    fake.rpc.homework_review = () => { s.items = []; return { points: 2 }; };
    fake.rpc.homework_review_cancel = () => ({ error: { message: 'three videos already' } });
    await toReview();
    fireEvent.click(screen.getByLabelText('3 из 3'));
    fireEvent.click(screen.getByText('Принять'));
    fireEvent.click(await screen.findByText('Отменить решение'));
    expect(await screen.findByText(/у ребенка уже 3 видео на проверке или в загрузке/)).toBeInTheDocument();
    expect(screen.getByText('Отменить решение')).toBeInTheDocument();
  });
  it('видео уже проверил другой тренер: понятный экран, без второй записи (В4)', async () => {
    const s = setup();
    fake.rpc.homework_review = () => { s.items = []; return { error: { message: 'already reviewed' } }; };
    await toReview();
    fireEvent.click(screen.getByLabelText('1 из 3'));
    fireEvent.click(screen.getByText('Принять'));
    expect(await screen.findByText('Видео больше не ждет проверки')).toBeInTheDocument();
    await waitFor(() => expect(dirtyGuard.isDirty()).toBe(false)); // снимается эффектом после отрисовки
  });
  it('новое задание: чужая ссылка отклонена, верные значения уходят числами', async () => {
    setup({ library: [] });
    fake.rpc.homework_task_save = () => 't9';
    fireEvent.click(await screen.findByRole('tab', { name: 'Задания' }));
    fireEvent.click(await screen.findByText('Новое задание'));
    fireEvent.change(await screen.findByLabelText('Название'), { target: { value: ' Змейка ' } });
    fireEvent.change(screen.getByLabelText('Ссылка на видеоурок (YouTube)'), { target: { value: 'https://evil.io/x' } });
    fireEvent.click(screen.getByText('Сохранить'));
    expect(await screen.findByRole('alert')).toHaveTextContent('YouTube');
    fireEvent.change(screen.getByLabelText('Ссылка на видеоурок (YouTube)'), { target: { value: 'https://youtu.be/dQw4w9WgXcQ' } });
    fireEvent.change(screen.getByLabelText('Уровень'), { target: { value: '3' } });
    fireEvent.click(screen.getByText('Сохранить'));
    await waitFor(() => expect(fake.rpcCalls('homework_task_save')).toEqual([{ p_id: null, p: { title: 'Змейка', skill: 'dribbling', level: 3, description: '', criteria: '', video_url: 'https://youtu.be/dQw4w9WgXcQ', difficulty: 1, points: 1 } }]));
    expect(await screen.findByText('Заданий пока нет')).toBeInTheDocument(); // вернулись в список на ту же вкладку
  });
  it('назначение группам со сроком; чужое задание без кнопок изменения (Д2)', async () => {
    setup({ library: [lt({ can_edit: false })] });
    fake.rpc.homework_assign = () => 1;
    fireEvent.click(await screen.findByRole('tab', { name: 'Задания' }));
    fireEvent.click(await screen.findByText('Восьмерка'));
    expect(await screen.findByText('Назначить группам')).toBeDisabled();
    expect(screen.queryByText('Изменить')).toBeNull();
    fireEvent.click(screen.getByText('U9'));
    fireEvent.change(screen.getByLabelText('Сдать до (необязательно)'), { target: { value: '2026-12-30' } });
    fireEvent.click(screen.getByText('Назначить группам'));
    expect(await screen.findByText(/Задание назначено/)).toBeInTheDocument();
    expect(fake.rpcCalls('homework_assign')).toEqual([{ p_task: 't1', p_groups: ['g1'], p_player: null, p_due: '2026-12-30' }]);
  });
  it('выключатель виден только администратору и требует подтверждения (Д6)', async () => {
    setup({ admin: true, enabled: false });
    fake.rpc.homework_set_enabled = () => null;
    fireEvent.click(await screen.findByRole('switch', { name: 'Показывать семьям' }));
    fireEvent.click(await screen.findByText('Показать'));
    await waitFor(() => expect(fake.rpcCalls('homework_set_enabled')).toEqual([{ p_on: true }]));
  });
  const chip = (name: string) => screen.findByRole('button', { name });
  it('пробная группа: выбор и включение одним запросом с увиденным состоянием (П3)', async () => {
    const s = setup({ admin: true, enabled: false, chosen: null });
    fake.rpc.homework_show = (a: { p_groups: string[] }) => { s.chosen = a.p_groups; s.enabled = true; return null; };
    expect(await chip('Весь клуб')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(await chip('U9'));
    expect(await chip('Весь клуб')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('switch', { name: 'Показывать семьям' }));
    expect(await screen.findByText(/Раздел увидят только группы: U9\./)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Показать'));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Показывать семьям' })).toBeChecked());
    expect(fake.rpcCalls('homework_show')).toEqual([{ p_groups: ['g1'], p_seen: 'off|all' }]);
    expect(fake.rpcCalls('homework_set_enabled')).toEqual([]);
    expect(await chip('U9')).toHaveAttribute('aria-pressed', 'true');
  });
  it('сохраненный выбор без правок тоже уходит вместе с включением (П3)', async () => {
    const s = setup({ admin: true, enabled: false, chosen: ['g1'] });
    fake.rpc.homework_show = () => { s.enabled = true; return null; };
    fireEvent.click(await screen.findByRole('switch', { name: 'Показывать семьям' }));
    fireEvent.click(await screen.findByText('Показать'));
    await waitFor(() => expect(fake.rpcCalls('homework_show')).toEqual([{ p_groups: ['g1'], p_seen: 'off|g1' }]));
  });
  it('другой администратор успел изменить показ: отказ, новое состояние и новое подтверждение (П3)', async () => {
    const s = setup({ admin: true, enabled: false, chosen: ['g1'] });
    fake.rpc.homework_show = () => { s.chosen = null; return { error: { message: 'audience changed' } }; };
    fireEvent.click(await screen.findByRole('switch', { name: 'Показывать семьям' }));
    fireEvent.click(await screen.findByText('Показать'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Другой администратор только что изменил показ раздела');
    await waitFor(async () => expect(await chip('Весь клуб')).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByRole('switch', { name: 'Показывать семьям' })).not.toBeChecked();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(fake.rpcCalls('homework_show')).toHaveLength(1);
    fireEvent.click(screen.getByRole('switch', { name: 'Показывать семьям' }));
    expect(await screen.findByText(/Раздел увидит весь клуб\./)).toBeInTheDocument(); // подтверждение называет новую аудиторию
  });
  it('выключение не зависит от выбора групп (П3)', async () => {
    const s = setup({ admin: true, chosen: ['g1'] });
    fake.rpc.homework_set_enabled = () => { s.enabled = false; return null; };
    fireEvent.click(await screen.findByRole('switch', { name: 'Показывать семьям' }));
    fireEvent.click(await screen.findByText('Скрыть'));
    await waitFor(() => expect(fake.rpcCalls('homework_set_enabled')).toEqual([{ p_on: false }]));
    expect(fake.rpcCalls('homework_show')).toEqual([]);
  });
  it('пустой выбор не сохраняется; расширение до всего клуба спрашивает подтверждение (П1)', async () => {
    setup({ admin: true, chosen: ['g1'] });
    fake.rpc.homework_show = () => null;
    fireEvent.click(await chip('U9'));
    fireEvent.click(await chip('Сохранить выбор'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Выберите хотя бы одну группу');
    fireEvent.click(await chip('Весь клуб'));
    fireEvent.click(await chip('Сохранить выбор'));
    expect(await screen.findByText('Раздел увидит весь клуб.')).toBeInTheDocument();
    expect(fake.rpcCalls('homework_show')).toEqual([]);
    fireEvent.click(await chip('Сохранить'));
    await waitFor(() => expect(fake.rpcCalls('homework_show')).toEqual([{ p_groups: null, p_seen: 'on|g1' }]));
    expect(fake.rpcCalls('homework_set_enabled')).toEqual([]);
  });
  it('до миграции 0413 выбора групп нет', async () => {
    setup({ admin: true });
    await screen.findByRole('switch', { name: 'Показывать семьям' });
    expect(screen.queryByText('Кому показывать')).toBeNull();
  });
  it('тренер видит, каким его группам показан раздел', async () => {
    setup({ chosen: ['g1', 'чужая'] });
    expect(await screen.findByText('Пробный запуск. Из ваших групп раздел видят: U9.')).toBeInTheDocument();
    expect(screen.queryByText('Кому показывать')).toBeNull();
  });
  it('тренеру выключателя нет', async () => {
    setup();
    expect(await screen.findByText('Проверка (1)')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).toBeNull();
  });
});
