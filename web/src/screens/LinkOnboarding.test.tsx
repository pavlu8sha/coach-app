import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import LinkOnboarding from './LinkOnboarding';
import type { Req } from './LinkStatus';

const req = (status: Req['status']): Req => ({ id: status, status, players: { full_name: 'Алексей Петров' } });
const show = (reqs: Req[]) => {
  const onOpenStatus = vi.fn();
  render(<LinkOnboarding reqs={reqs} onApproved={() => {}} onOpenStatus={onOpenStatus} />);
  return onOpenStatus;
};

describe('родитель без привязанного ребенка', () => {
  it('нет запросов: три шага и один главный переход к поиску', () => {
    show([]);
    expect(screen.getByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /Статус запросов/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Найти ребенка' }));
    expect(screen.getByLabelText('Фамилия или имя ребенка')).toBeInTheDocument();
  });

  it('нет запросов: «Просто посмотреть клуб» только если передан обработчик', () => {
    const onGuest = vi.fn();
    const { unmount } = render(<LinkOnboarding reqs={[]} onApproved={() => {}} onOpenStatus={() => {}} onGuest={onGuest} />);
    fireEvent.click(screen.getByRole('button', { name: 'Просто посмотреть клуб' }));
    expect(onGuest).toHaveBeenCalled();
    unmount();
    show([]);
    expect(screen.queryByRole('button', { name: 'Просто посмотреть клуб' })).toBeNull();
  });

  it('запрос ждет: поиск скрыт, повторный запрос не предлагается, есть статус', () => {
    const open = show([req('pending')]);
    expect(screen.getByRole('heading', { name: 'Запрос отправлен' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Фамилия или имя ребенка')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Найти ребенка' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Статус запросов/ }));
    expect(open).toHaveBeenCalled();
  });

  it('запрос ждет: другого ребенка добавить можно', () => {
    show([req('pending')]);
    fireEvent.click(screen.getByRole('button', { name: 'Добавить другого ребенка' }));
    expect(screen.getByLabelText('Фамилия или имя ребенка')).toBeInTheDocument();
  });

  it('запрос отклонен: объяснение, ссылка администратору и поиск снова', () => {
    show([req('rejected')]);
    expect(screen.getByText(/Прошлый запрос был отклонен/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /написать администратору/ })).toHaveAttribute('href', expect.stringContaining('t.me/'));
    expect(screen.getByRole('button', { name: 'Найти ребенка' })).toBeInTheDocument();
  });

  it('подтвержден, но ребенка нет: восстановление доступа без зацикливания на поиске', () => {
    show([req('approved')]);
    expect(screen.getByRole('heading', { name: 'Ребенок пока не отображается' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Найти ребенка' })).toBeNull();
    expect(screen.getByRole('link', { name: /напишите администратору/ })).toBeInTheDocument();
  });

  // Условия приемки: docs/acceptance/link-sync-761-2026-11-28.md (условия 10-11)
  describe('approved без ребенка: повторная проверка (#761)', () => {
    it('нет совета перезапускать приложение; кнопка «Проверить снова» вызывает обновление', () => {
      const onRetry = vi.fn();
      render(<LinkOnboarding reqs={[req('approved')]} onApproved={() => {}} onOpenStatus={() => {}} onRetry={onRetry} />);
      expect(document.body.textContent).not.toMatch(/Закройте приложение/);
      expect(screen.queryByText(/Проверили:/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Проверить снова' }));
      expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('пока идет проверка: «Проверяю…», кнопка недоступна; после проверки без результата сообщается об этом', () => {
      const onRetry = vi.fn();
      const view = (checking: boolean, checks: number) => <LinkOnboarding reqs={[req('approved')]} onApproved={() => {}} onOpenStatus={() => {}} onRetry={onRetry} checking={checking} checks={checks} />;
      const { rerender } = render(view(false, 1));
      expect(screen.queryByText(/Проверили:/)).toBeNull(); // загрузка до нажатия сообщения не вызывает
      fireEvent.click(screen.getByRole('button', { name: 'Проверить снова' }));
      rerender(view(true, 1));
      expect(screen.getByRole('button', { name: 'Проверяю…' })).toBeDisabled();
      expect(screen.queryByText(/Проверили:/)).toBeNull();
      rerender(view(false, 2));
      expect(screen.getByRole('status')).toHaveTextContent('Проверили: ребенок пока не отображается.');
      expect(screen.getByRole('button', { name: 'Проверить снова' })).toBeEnabled();
    });

    it('проверка завершилась до отрисовки «Проверяю…» (быстрый ответ): сообщение все равно показывается', () => {
      const view = (checks: number) => <LinkOnboarding reqs={[req('approved')]} onApproved={() => {}} onOpenStatus={() => {}} onRetry={() => {}} checks={checks} />;
      const { rerender } = render(view(3));
      fireEvent.click(screen.getByRole('button', { name: 'Проверить снова' }));
      rerender(view(4));
      expect(screen.getByRole('status')).toHaveTextContent('Проверили: ребенок пока не отображается.');
    });

    it('без обработчика кнопки нет, остальные состояния не меняются', () => {
      show([req('approved')]);
      expect(screen.queryByRole('button', { name: /Проверить снова/ })).toBeNull();
      expect(screen.getByRole('heading', { name: 'Ребенок пока не отображается' })).toBeInTheDocument();
    });
  });

  describe('поиск как запись стека (#732)', () => {
    const back = () => screen.queryByRole('button', { name: 'Назад' });
    const cases: [string, Req[], string][] = [
      ['обзор шагов', [], 'Найти ребенка'],
      ['запрос отправлен', [req('pending')], 'Добавить другого ребенка'],
      ['ребенок не отображается', [req('approved')], 'Найти другого ребенка'],
    ];
    it.each(cases)('%s: «Назад» возвращает к шагу, поиск открывается снова', (_n, reqs, action) => {
      show(reqs);
      expect(back()).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: action }));
      expect(screen.getByLabelText('Фамилия или имя ребенка')).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Фамилия или имя ребенка'), { target: { value: 'Иван' } });
      fireEvent.click(back()!);
      expect(screen.queryByLabelText('Фамилия или имя ребенка')).toBeNull();
      expect(screen.getByRole('button', { name: action })).toBeInTheDocument();
      expect(back()).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: action }));
      expect(screen.getByLabelText('Фамилия или имя ребенка')).toHaveValue('');
    });
  });
});

describe('#1220 переход к своим заявкам', () => {
  it('кнопка называется так же, как экран: «Мои заявки»', () => {
    show([req('pending')]);
    expect(screen.getByRole('button', { name: 'Мои заявки' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Пробные тренировки' })).toBeNull();
  });
});

// #1332: на экранах ожидания доступен штатный путь смены роли, без действий с заявками
describe('смена роли на экранах ожидания (#1332)', () => {
  const view = (reqs: Req[], onChangeRole?: () => void) =>
    render(<LinkOnboarding reqs={reqs} onApproved={() => {}} onOpenStatus={() => {}} onGuest={() => {}} onRetry={() => {}} onChangeRole={onChangeRole} />);

  it.each([
    ['запрос отправлен', [req('pending')], 'Запрос отправлен'],
    ['ребенок не отображается', [req('approved')], 'Ребенок пока не отображается'],
  ] as const)('%s: «Сменить роль» вызывает только обработчик смены роли', (_n, reqs, title) => {
    const onChangeRole = vi.fn();
    view([...reqs], onChangeRole);
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Сменить роль' }));
    expect(onChangeRole).toHaveBeenCalledTimes(1);
    // экран и его остальные действия не меняются
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Статус запросов/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Мои заявки' })).toBeInTheDocument();
  });

  it.each([
    ['запрос отправлен', [req('pending')]],
    ['ребенок не отображается', [req('approved')]],
  ] as const)('%s: без обработчика кнопки нет', (_n, reqs) => {
    view([...reqs]);
    expect(screen.queryByRole('button', { name: 'Сменить роль' })).toBeNull();
    expect(screen.queryByText('Выбрали роль по ошибке?')).toBeNull();
  });

  it('обычный экран не меняется: «Просто посмотреть клуб» без отдельной смены роли', () => {
    view([], vi.fn());
    expect(screen.getByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Просто посмотреть клуб' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Сменить роль' })).toBeNull();
  });
});

