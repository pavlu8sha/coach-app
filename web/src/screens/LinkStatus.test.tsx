import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { supabase } from '../lib/supabase';
import LinkStatus from './LinkStatus';

function seed() {
  fake.db.link_requests = [
    { id: 'r1', user_id: 'u', status: 'pending', players: { full_name: 'Алексей Петров' } },
    { id: 'r2', user_id: 'u', status: 'rejected', players: { full_name: 'Мария Петрова' } },
    { id: 'r3', user_id: 'u', status: 'approved', players: { full_name: 'Иван Петров' } },
  ];
}

const openHistory = async () => {
  const toggle = await screen.findByRole('button', { name: /История запросов/ });
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  return toggle;
};

describe('«Статус привязки»', () => {
  it('показывает статусы и действия только там, где они возможны', async () => {
    seed();
    render(<LinkStatus onBack={() => {}} />);
    expect(await screen.findByText('Ждет подтверждения')).toBeInTheDocument();
    await openHistory();
    expect(screen.getByText('Запрос подтвержден')).toBeInTheDocument();
    expect(screen.getByText('Отклонено')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Отменить запрос' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Попробовать снова' })).toHaveLength(1);
  });

  it('отмена запроса требует подтверждения', async () => {
    seed();
    render(<LinkStatus onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить запрос' }));
    expect(fake.rpcCalls('cancel_link')).toHaveLength(0);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отмена' }));
    expect(fake.rpcCalls('cancel_link')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Отменить запрос' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить запрос' }));
    await waitFor(() => expect(fake.rpcCalls('cancel_link')).toEqual([{ r: 'r1' }]));
  });

  it('повтор отклоненного: понятное сообщение, если еще рано', async () => {
    seed();
    fake.rpc.retry_link = () => ({ error: { message: 'retry too soon' } });
    render(<LinkStatus onBack={() => {}} />);
    await openHistory();
    fireEvent.click(await screen.findByRole('button', { name: 'Попробовать снова' }));
    expect(await screen.findByText(/не раньше чем через сутки/)).toBeInTheDocument();
    expect(fake.rpcCalls('retry_link')).toEqual([{ r: 'r2' }]);
  });

  it('если функция еще не установлена в базе, не показывает техническую ошибку', async () => {
    seed();
    fake.rpc.cancel_link = () => ({ error: { message: 'Could not find the function public.cancel_link' } });
    render(<LinkStatus onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить запрос' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить запрос' }));
    expect(await screen.findByText('Это действие пока недоступно.')).toBeInTheDocument();
  });

  it('при ошибке загрузки есть кнопка «Повторить»', async () => {
    fake.errors.link_requests = 'connection reset by peer (SQLSTATE 08006)';
    render(<LinkStatus onBack={() => {}} />);
    expect(await screen.findByText('Не удалось выполнить действие. Попробуйте еще раз.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/SQLSTATE|connection reset/);
    delete fake.errors.link_requests;
    fake.db.link_requests = [];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Запросов пока нет')).toBeInTheDocument();
  });

  // Условия приемки: docs/acceptance/link-trial-error-handling-2026-11-20.md
  describe('ошибки и сброс busy', () => {
    let spy: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { spy = vi.spyOn(console, 'error').mockImplementation(() => undefined); });
    afterEach(() => spy.mockRestore());

    it('повтор: отклоненный Promise — «Нет связи», кнопка снова доступна, повторное нажатие работает', async () => {
      seed();
      fake.rpc.retry_link = () => Promise.reject(new TypeError('Failed to fetch'));
      render(<LinkStatus onBack={() => {}} />);
      await openHistory();
      fireEvent.click(await screen.findByRole('button', { name: 'Попробовать снова' }));
      expect(await screen.findByText(/Нет связи/)).toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/retry_link|Failed to fetch/);
      const again = await screen.findByRole('button', { name: 'Попробовать снова' });
      expect(again).toBeEnabled();
      fake.rpc.retry_link = () => null;
      fireEvent.click(again);
      await waitFor(() => expect(fake.rpcCalls('retry_link')).toHaveLength(2));
    });

    it('отмена: неизвестная ошибка базы — общий текст без сырого сообщения', async () => {
      seed();
      fake.rpc.cancel_link = () => ({ error: { message: 'deadlock detected (SQLSTATE 40P01) in cancel_link' } });
      render(<LinkStatus onBack={() => {}} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Отменить запрос' }));
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить запрос' }));
      expect(await screen.findByText('Не удалось выполнить действие. Попробуйте еще раз.')).toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/deadlock|SQLSTATE|cancel_link/);
    });

    it('загрузка: отклоненный Promise — сообщение и «Повторить», без необработанного отказа', async () => {
      seed();
      const g = vi.spyOn(supabase.auth, 'getUser').mockRejectedValueOnce(new TypeError('Failed to fetch'));
      render(<LinkStatus onBack={() => {}} />);
      expect(await screen.findByText(/Нет связи/)).toBeInTheDocument();
      expect(document.body.textContent).not.toContain('Failed to fetch');
      g.mockRestore();
      fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
      expect(await screen.findByText('Алексей Петров')).toBeInTheDocument();
    });
  });
});

// Условия приемки: docs/acceptance/link-sync-761-2026-11-28.md (условия 12-16)
describe('«Статус привязки»: текст соответствует доступу (#761)', () => {
  const OK = 'Ребенок привязан и виден на вкладке «Ребенок».';
  const NOT_SEEN = /Сейчас ребенок не отображается в вашем списке/;
  const seedApproved = () => { fake.db.link_requests = [{ id: 'r3', user_id: 'u', status: 'approved', player_id: 'p3', players: { full_name: 'Иван Петров' } }]; };
  const kidP3 = { player_id: 'p3', full_name: 'Иван Петров', group_id: null, group_name: null };

  it('12: ребенок есть в my_children (по player_id): «виден на вкладке»', async () => {
    seedApproved();
    fake.rpc.my_children = () => [kidP3];
    render(<LinkStatus onBack={() => {}} />);
    await openHistory();
    expect(await screen.findByText(OK)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Проверить снова' })).toBeNull();
  });

  it('12: у запроса нет player_id: сверка по имени', async () => {
    fake.db.link_requests = [{ id: 'r3', user_id: 'u', status: 'approved', players: { full_name: 'Иван Петров' } }];
    fake.rpc.my_children = () => [kidP3];
    render(<LinkStatus onBack={() => {}} />);
    await openHistory();
    expect(await screen.findByText(OK)).toBeInTheDocument();
  });

  it('14: подтвержден, но ребенка нет: не утверждает «виден», есть «Проверить снова», и он перечитывает данные', async () => {
    seedApproved();
    let visible = false;
    fake.rpc.my_children = () => (visible ? [kidP3] : []);
    render(<LinkStatus onBack={() => {}} />);
    await openHistory();
    expect(await screen.findByText(NOT_SEEN)).toBeInTheDocument();
    expect(screen.queryByText(OK)).toBeNull();
    visible = true;
    fireEvent.click(screen.getByRole('button', { name: 'Проверить снова' }));
    expect(await screen.findByText(OK)).toBeInTheDocument();
    expect(screen.queryByText(NOT_SEEN)).toBeNull();
  });

  it('повторная проверка: сразу показывает ожидание, блокирует повторы, сообщает даже неизменившийся результат', async () => {
    seedApproved();
    fake.rpc.my_children = () => [];
    render(<LinkStatus onBack={() => {}} />);
    await openHistory();
    await screen.findByText(NOT_SEEN);
    let finish!: (value: unknown) => void;
    fake.rpc.my_children = () => new Promise(resolve => { finish = resolve; });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить снова' }));
    const loading = screen.getByRole('button', { name: 'Проверяю…' });
    expect(loading).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Проверяю текущую привязку…');
    expect(screen.queryByText(NOT_SEEN)).toBeNull();
    fireEvent.click(loading);
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(fake.rpcCalls('my_children')).toHaveLength(2);
    await act(async () => finish([]));
    expect(await screen.findByText('Результат проверки:')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Сейчас ребенок не отображается в вашем списке.');
    expect(screen.getByText('Запрос подтвержден')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Проверить снова' })).toBeEnabled();
  });

  it('повторная проверка: сетевой сбой, затем необходимость согласия — оба результата явно видны', async () => {
    seedApproved();
    fake.rpc.my_children = () => [];
    render(<LinkStatus onBack={() => {}} />);
    await openHistory();
    await screen.findByText(NOT_SEEN);
    fake.rpc.my_children = () => ({ error: { message: 'network offline' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить снова' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Результат проверки: Не удалось проверить, виден ли ребенок.'));
    expect(screen.queryByText(NOT_SEEN)).toBeNull();
    expect(screen.getByText('Запрос подтвержден')).toBeInTheDocument();
    fake.rpc.my_children = () => [];
    fake.rpc.my_pending_consents = () => [{ player_id: 'p3', full_name: 'Синтетический игрок', group_name: null, version_id: 'v1', version: '1' }];
    fireEvent.click(screen.getByRole('button', { name: 'Проверить снова' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Осталось принять согласие'));
    expect(screen.getByRole('status')).toHaveTextContent('Результат проверки:');
    expect(screen.queryByRole('button', { name: 'Проверить снова' })).toBeNull();
    expect(screen.queryByText(OK)).toBeNull();
  });

  it('при сбое перечитывания запросов сохраняет исторические строки, отмечает результат и дает повторить', async () => {
    seedApproved();
    fake.rpc.my_children = () => [];
    render(<LinkStatus onBack={() => {}} />);
    await openHistory();
    await screen.findByText(NOT_SEEN);
    fake.rpc.my_link_requests = () => ({ error: { message: 'offline' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить снова' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Показана история последней успешной загрузки.');
    expect(screen.getByText('Запрос подтвержден')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Не удалось проверить, виден ли ребенок.');
    fake.rpc.my_link_requests = () => [{ id: 'r3', status: 'approved', player_id: 'p3', full_name: 'Синтетический игрок' }];
    fake.rpc.my_children = () => [kidP3];
    fireEvent.click(screen.getByRole('button', { name: 'Проверить снова' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(OK));
    expect(screen.getByRole('status')).toHaveTextContent('Результат проверки:');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('другой ребенок в my_children не подтверждает доступ к этому', async () => {
    seedApproved();
    fake.rpc.my_children = () => [{ player_id: 'p9', full_name: 'Мария Иванова', group_id: null, group_name: null }];
    render(<LinkStatus onBack={() => {}} />);
    await openHistory();
    expect(await screen.findByText(NOT_SEEN)).toBeInTheDocument();
  });

  it('13: ребенок ждет принятия согласия: так и сказано', async () => {
    seedApproved();
    fake.rpc.my_children = () => [];
    fake.rpc.my_pending_consents = () => [{ player_id: 'p3', full_name: 'Иван Петров', group_name: null, version_id: 'v1', version: '1' }];
    render(<LinkStatus onBack={() => {}} />);
    expect(await screen.findByText(/Осталось принять согласие/)).toBeInTheDocument();
    expect(screen.queryByText(OK)).toBeNull();
  });

  it('15: сбой проверки доступа: статусы показаны, у подтвержденного нейтральный текст и «Проверить снова»', async () => {
    seedApproved();
    fake.rpc.my_children = () => ({ error: { message: 'boom' } });
    render(<LinkStatus onBack={() => {}} />);
    expect(await screen.findByText('Запрос подтвержден')).toBeInTheDocument();
    expect(await screen.findByText(/Не удалось проверить, виден ли ребенок/)).toBeInTheDocument();
    expect(screen.queryByText(OK)).toBeNull();
    expect(document.body.textContent).not.toMatch(/boom/);
    fake.rpc.my_children = () => [kidP3];
    fireEvent.click(screen.getByRole('button', { name: 'Проверить снова' }));
    expect(await screen.findByText(OK)).toBeInTheDocument();
  });

  it('15: сбой проверки согласий тоже не прячет статусы', async () => {
    seedApproved();
    fake.rpc.my_children = () => [];
    fake.rpc.my_pending_consents = () => ({ error: { message: 'boom' } });
    render(<LinkStatus onBack={() => {}} />);
    expect(await screen.findByText('Запрос подтвержден')).toBeInTheDocument();
    expect(await screen.findByText(/Не удалось проверить, виден ли ребенок/)).toBeInTheDocument();
  });

  it('16: тексты ожидающего и отклоненного запросов не меняются, лишних кнопок нет', async () => {
    seed();
    fake.rpc.my_children = () => [];
    render(<LinkStatus onBack={() => {}} />);
    expect(await screen.findByText(/Администратор клуба проверит запрос/)).toBeInTheDocument();
    await openHistory();
    expect(screen.getByText('Можно попробовать снова или спросить администратора клуба.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Проверить снова' })).toHaveLength(1); // только у подтвержденного
  });
});


describe('История завершенных запросов (#1505)', () => {
  const req = (id: string, status: 'pending' | 'approved' | 'rejected') =>
    ({ id, status, player_id: id, full_name: 'Синтетический игрок ' + id });

  it('ожидание и согласие видны сразу; видимый, отсутствующий и отклоненный — в истории, по умолчанию свернутой', async () => {
    fake.rpc.my_link_requests = () => [req('wait', 'pending'), req('consent', 'approved'), req('visible', 'approved'), req('missing', 'approved'), req('reject', 'rejected')];
    fake.rpc.my_children = () => [{ player_id: 'visible', full_name: 'Синтетический игрок visible', group_id: null, group_name: null }];
    fake.rpc.my_pending_consents = () => [{ player_id: 'consent', full_name: 'Синтетический игрок consent', version_id: 'v1', version: '1' }];
    render(<LinkStatus onBack={() => {}} />);
    const toggle = await screen.findByRole('button', { name: 'История запросов (3)' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const panel = document.getElementById(toggle.getAttribute('aria-controls')!);
    expect(panel).not.toBeVisible();
    expect(screen.getByText('Синтетический игрок wait')).toBeVisible();
    expect(screen.getByText('Синтетический игрок consent')).toBeVisible();
    expect(screen.getByText(/Осталось принять согласие/)).toBeVisible();
    for (const id of ['visible', 'missing', 'reject']) expect(screen.queryByText('Синтетический игрок ' + id)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Проверить снова' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Попробовать снова' })).toBeNull();
    fireEvent.click(toggle);
    expect(panel).toBeVisible();
    expect(within(panel!).getByText(/Ребенок привязан и виден/)).toBeVisible();
    expect(within(panel!).getByText(/Сейчас ребенок не отображается/)).toBeVisible();
    expect(within(panel!).getByRole('button', { name: 'Проверить снова' })).toBeEnabled();
    expect(within(panel!).getByRole('button', { name: 'Попробовать снова' })).toBeEnabled();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(panel).not.toBeVisible();
    expect(fake.rpcCalls('retry_link')).toHaveLength(0);
    expect(fake.rpcCalls('cancel_link')).toHaveLength(0);
  });

  it('неизвестная проверка остается активной; после проверки результат открыт и фокус сохранен', async () => {
    fake.rpc.my_link_requests = () => [req('a', 'approved')];
    fake.rpc.my_children = () => ({ error: { message: 'offline' } });
    render(<LinkStatus onBack={() => {}} />);
    const check = await screen.findByRole('button', { name: 'Проверить снова' });
    expect(screen.queryByRole('button', { name: /История запросов/ })).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Не удалось проверить');
    fake.rpc.my_children = () => [];
    check.focus();
    fireEvent.click(check);
    const toggle = await screen.findByRole('button', { name: 'История запросов (1)' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Активных запросов нет.')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Результат проверки: Сейчас ребенок не отображается');
    expect(screen.getByRole('article', { name: 'Синтетический игрок a' })).toHaveFocus();
  });

  it('после сетевого сбоя проверяемые старые строки не скрыты в истории', async () => {
    fake.rpc.my_link_requests = () => [req('a','approved'), req('b','rejected')];
    fake.rpc.my_children = () => [];
    render(<LinkStatus onBack={() => {}} />);
    await openHistory();
    fake.rpc.my_link_requests = () => ({ error: { message: 'offline' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить снова' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Показана история последней успешной загрузки.');
    expect(screen.queryByRole('button', { name: /История запросов/ })).toBeNull();
    expect(screen.getByText('Синтетический игрок a')).toBeVisible();
    expect(screen.getByText('Синтетический игрок b')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Попробовать снова' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Проверить снова' })).toBeEnabled();
  });

  it('повтор отклоненного переносит только новый ожидающий запрос в основной список и сохраняет фокус', async () => {
    let rows = [req('a','rejected'), req('b','approved')];
    fake.rpc.my_link_requests = () => rows;
    fake.rpc.my_children = () => [];
    fake.rpc.retry_link = () => { rows = [req('a','pending'), req('b','approved')]; return null; };
    render(<LinkStatus onBack={() => {}} />);
    await openHistory();
    const retry = screen.getByRole('button', { name: 'Попробовать снова' });
    retry.focus();
    fireEvent.click(retry);
    await screen.findByText('Ждет подтверждения');
    const toggle = screen.getByRole('button', { name: 'История запросов (1)' });
    const moved = screen.getByRole('article', { name: 'Синтетический игрок a' });
    expect(moved).toHaveFocus();
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).not.toContainElement(moved);
    expect(within(moved).getByRole('button', { name: 'Отменить запрос' })).toBeEnabled();
    expect(fake.rpcCalls('retry_link')).toEqual([{ r: 'a' }]);
  });
});
