import { failNth } from '../test/failNth';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Leads from './Leads';

const lead = (id: string, name: string, status: string, extra = {}) => ({
  id, stage: 'initial', revision: 0, full_name: name, phone: '+995 555 12 34 56', parent_name: 'Анна', username: 'anna', birth_year: 2017, status, note: null, created_at: '2026-10-20T10:00:00Z', source: 'bot', telegram_id: 99102, consent_at: '2026-10-20T10:00:00Z', ...extra,
});

describe('«Заявки»', () => {
  it('«В работе» скрывает вступивших и отказавшихся; «Все» показывает всех', async () => {
    fake.db.trials = [lead('a', 'Иван Петров', 'new'), lead('b', 'Вступил Ребенок', 'joined'), lead('c', 'Отказ Ребенок', 'declined')];
    render(<Leads />);
    expect(await screen.findByText('Иван Петров, 2017 г.р.')).toBeInTheDocument();
    expect(screen.queryByText(/Вступил/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Все' }));
    expect(screen.getByText(/Вступил Ребенок/)).toBeInTheDocument();
    expect(screen.getByText(/Отказ Ребенок/)).toBeInTheDocument();
  });

  it('ссылки на Telegram и телефон безопасно собраны из данных', async () => {
    fake.db.trials = [lead('a', 'Иван Петров', 'new', { username: 'a b"><x', phone: '+995 (555) 12-34-56' })];
    render(<Leads />);
    await screen.findByText('Иван Петров, 2017 г.р.');
    expect(screen.getByText('@a b"><x')).toBeVisible();
    expect(screen.getByText('+995 (555) 12-34-56')).toBeVisible();
    const tg = screen.getByRole('link', { name: 'Telegram' });
    expect(tg.getAttribute('href')).toBe('https://t.me/a%20b%22%3E%3Cx');
    expect(screen.getByRole('link', { name: 'Позвонить' }).getAttribute('href')).toBe('tel:+995555123456');
    expect(document.querySelector('x')).toBeNull();
  });

  it('смена статуса уходит в lead_set_status вместе с заметкой', async () => {
    fake.db.trials = [lead('a', 'Иван Петров', 'new')];
    fake.rpc.lead_set_status = () => null;
    render(<Leads />);
    const card = (await screen.findByText('Иван Петров, 2017 г.р.')).closest('.ks-card') as HTMLElement;
    const summary = within(card).getByText('Заметка');
    expect(summary.closest('details')).not.toHaveAttribute('open');
    fireEvent.click(summary);
    fireEvent.change(within(card).getByLabelText('Заметка'), { target: { value: 'Позвонили' } });
    fireEvent.click(within(card).getByText('Заметка · черновик'));
    expect(summary.closest('details')).not.toHaveAttribute('open');
    expect(fake.rpcCalls('lead_set_status')).toEqual([]);
    fireEvent.click(within(card).getByRole('button', { name: 'Отметить контакт' }));
    await waitFor(() => expect(fake.rpcCalls('lead_set_status')).toEqual([{ i: 'a', st: 'contacted', nt: 'Позвонили' }]));
  });

  it.each([
    [null, null, false],
    ['   ', '', false],
    ['+995 555 12 34 56', null, true],
    [null, 'anna', true],
  ])('подсказка о контакте для новой заявки (%s, %s): %s', async (phone, username, visible) => {
    fake.db.trials = [lead('a', 'Иван Петров', 'new', { phone, username })];
    render(<Leads />);
    await screen.findByText('Иван Петров, 2017 г.р.');
    const hint = screen.queryByText('Свяжитесь с родителем по указанному контакту.');
    if (visible) expect(hint).toBeInTheDocument();
    else expect(hint).not.toBeInTheDocument();
  });

  it('разделяет текущий статус и имеющиеся действия, не подтверждая посещение пробной', async () => {
    fake.db.trials = [lead('a', 'После контакта', 'contacted', { source: 'app' }), lead('b', 'После пробной', 'trial')];
    render(<Leads />);
    const contacted = within((await screen.findByText(/После контакта/)).closest('.ks-card') as HTMLElement);
    expect(contacted.getByText('Связались')).toBeInTheDocument();
    expect(contacted.getByText('Согласуйте следующий шаг с семьей.')).toBeInTheDocument();
    expect(contacted.queryByRole('button', { name: 'Отметить «В клубе»' })).not.toBeInTheDocument();
    expect(contacted.getByRole('button', { name: 'Пригласить на пробную' })).toBeInTheDocument();
    const trial = within(screen.getByText(/После пробной/).closest('.ks-card') as HTMLElement);
    expect(trial.getByText('Пробное')).toBeInTheDocument();
    expect(trial.getByText('Уточните, состоялась ли пробная и что решили дальше.')).toBeInTheDocument();
    expect(trial.queryByRole('button', { name: 'Отметить «Пробное»' })).not.toBeInTheDocument();
    expect(fake.rpcCalls('lead_set_status')).toEqual([]);
  });

  it('копирует именно видимые контакты, сбой не скрывает их и не меняет заявку', async () => {
    fake.db.trials = [lead('a', 'Test Player', 'new', { username: 'long_fixture_contact', phone: '+00 (555) 00-11' })];
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      render(<Leads />);
      const button = await screen.findByRole('button', { name: 'Скопировать контакты' });
      fireEvent.click(button);
      expect(await screen.findByText('Скопировано.')).toBeVisible();
      expect(writeText).toHaveBeenCalledWith('@long_fixture_contact\n+00 (555) 00-11');
      fireEvent.click(button);
      expect(await screen.findByText(/выделите текст вручную/)).toBeVisible();
      expect(screen.getByText('@long_fixture_contact')).toBeVisible();
      expect(fake.rpcCalls('lead_set_status')).toEqual([]);
      expect(fake.rpcCalls('trial_move')).toEqual([]);
    } finally {
      if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('у новой заявки основной шаг – отметить контакт, в других действиях остается настоящее приглашение', async () => {
    fake.db.trials = [lead('a', 'Test Player', 'new')];
    render(<Leads />);
    await screen.findByText('Test Player, 2017 г.р.');
    expect(screen.getByRole('button', { name: 'Отметить контакт' }).closest('details')).toBeNull();
    const more = screen.getByText('Другие действия');
    expect(more.closest('details')).not.toHaveAttribute('open');
    fireEvent.click(more);
    const options = within(more.closest('details')!);
    fireEvent.click(options.getByRole('button', { name: 'Пригласить на пробную' }));
    expect(options.getByRole('button', { name: 'Отправить приглашение' })).toBeDisabled();
    expect(options.getByRole('button', { name: 'Отклонить заявку' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отметить «В клубе»' })).toBeNull();
    expect(fake.rpcCalls('trial_move')).toEqual([]);
  });

  it('раскрытие не дает приглашать без согласия, закрытую старую заявку нельзя повторно зачислить', async () => {
    fake.db.trials = [lead('a', 'Legacy', 'new', { consent_at: null }), lead('b', 'Archived', 'joined')];
    render(<Leads />);
    await screen.findByText('Legacy, 2017 г.р.');
    fireEvent.click(screen.getByText('Другие действия'));
    expect(screen.getByText(/Попросите взрослого войти в KicksApp/)).toBeVisible();
    expect(screen.queryByText('Пригласить на пробную')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Все' }));
    const archived = within(screen.getByText('Archived, 2017 г.р.').closest('article')!);
    expect(archived.getByText('В клубе')).toBeVisible();
    expect(archived.getByText('@anna')).toBeVisible();
    expect(archived.queryByText('Другие действия')).toBeNull();
    expect(archived.queryByText('Оформить в группу')).toBeNull();
  });

  it('на этапе анкеты сохраняет проверку игрока и исправление без прямого перевода в клуб', async () => {
    fake.db.trials = [lead('a', 'Staged', 'trial', { stage: 'ready', club_id: 'c', applicant_name: 'Staged', applicant_birth: '2017-01-01', trial_group: 'g' })];
    fake.db.players = [];
    render(<Leads />);
    await screen.findByText('Staged, 2017 г.р.');
    expect(screen.getByRole('button', { name: 'Оформить в группу' })).toBeDisabled();
    const more = screen.getByText('Другие действия');
    fireEvent.click(more);
    expect(within(more.closest('details')!).getByRole('button', { name: 'Вернуть анкету на исправление' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отметить «В клубе»' })).toBeNull();
    expect(fake.rpcCalls('trial_move')).toEqual([]);
  });

  it('пока миграция не применена, экран объясняет причину', async () => {
    fake.errors.trials = 'column trials.birth_year does not exist';
    render(<Leads />);
    expect(await screen.findByText(/миграция 0039/)).toBeInTheDocument();
  });
});

describe('#1617 · очередь по текущему этапу', () => {
  const many = () => Array.from({ length: 301 }, (_, i) => lead(String(1000+i), 'Тест ' + i, 'new'));
  it('поиск охватывает все страницы, карточки добавляются порциями', async () => {
    fake.db.trials = many();
    render(<Leads />);
    await screen.findByText('Найдено заявок: 301', {}, { timeout: 5000 });
    expect(screen.queryByText('Тест 30, 2017 г.р.')).toBeNull();
    fireEvent.click(screen.getByText('Показать еще заявки'));
    expect(screen.getByText('Тест 30, 2017 г.р.')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Найти заявку'), { target: { value: 'Тест 300' } });
    expect(screen.getByText('Тест 300, 2017 г.р.')).toBeVisible();
    expect(screen.getByText('Найдено заявок: 1')).toBeVisible();
  });
  it('при сбое второй страницы не показывает неполный список', async () => {
    fake.db.trials = many();
    const failure = failNth('trials', 2);
    try {
      render(<Leads />);
      const retry = await screen.findByRole('button', { name: 'Повторить' });
      expect(screen.queryByText(/Найдено заявок/)).toBeNull();
      fake.db.trials = [lead('1','Повтор','new')];
      fireEvent.click(retry);
      expect(await screen.findByText('Повтор, 2017 г.р.')).toBeVisible();
    } finally { failure.restore(); }
  });
  it('отбирает после пробной по источнику и группе, сброс возвращает все активные', async () => {
    fake.db.trials = [
      lead('a','Первый','trial',{stage:'present',groups:{name:'U9',location:'Isani'}}),
      lead('b','Второй','trial',{stage:'present',source:'web'}),
      lead('c','Третий','new',{created_at:'2020-01-01T00:00:00Z'}),
    ];
    render(<Leads />);
    await screen.findByText('После пробной ждут решения · 2');
    const select = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
    select('Этап заявки','present');
    select('Источник заявки','bot');
    select('Филиал предложенной группы','Isani');
    expect(screen.getByText('Первый, 2017 г.р.')).toBeVisible();
    expect(screen.getByText('Найдено заявок: 1')).toBeVisible();
    select('Источник заявки','web');
    expect(screen.getByText('Ничего не найдено')).toBeVisible();
    fireEvent.click(screen.getByText('Сбросить отбор заявок'));
    expect(screen.getByText('Найдено заявок: 3')).toBeVisible();
    select('Этап заявки','overdue');
    expect(screen.getByText('Третий, 2017 г.р.')).toBeVisible();
    expect(screen.getByText('Найдено заявок: 1')).toBeVisible();
  });
});
