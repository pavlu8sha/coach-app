import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import TrialForm from './TrialForm';
import { setLangForTests } from '../i18n';

// Условия приемки: docs/acceptance/link-trial-error-handling-2026-11-20.md
const YEAR = new Date().getFullYear();
const fill = () => {
  const t = (p: string, v: string) => fireEvent.change(screen.getByLabelText(p), { target: { value: v } });
  t('Имя и фамилия ребенка', 'Ivan Petrov');
  t('Год рождения ребенка', String(YEAR - 8));
  fireEvent.click(screen.getByText('К контактам'));
  t('Ваше имя', 'Анна');
  t('Телефон', '+995555123456');
  fireEvent.click(screen.getByText('Проверить заявку'));
  fireEvent.click(screen.getByRole('checkbox'));
};
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Отправить заявку' }));

describe('TrialForm: ошибки отправки', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { spy = vi.spyOn(console, 'error').mockImplementation(() => undefined); });
  afterEach(() => spy.mockRestore());
  const noRaw = () => expect(document.body.textContent).not.toMatch(/lead_submit_app|SQLSTATE|Failed to fetch|permission denied|42501/);

  it('успех: заявка уходит с теми же полями', async () => {
    fake.rpc.lead_submit_app = () => null;
    render(<TrialForm startOpen />);
    fill();
    submit();
    expect(await screen.findByText('Заявка отправлена')).toBeInTheDocument();
    expect(fake.rpcCalls('lead_submit_app')).toEqual([{ parent: 'Анна', child: 'Ivan Petrov', byear: YEAR - 8, phone: '+995555123456', wish: null, consent: true }]);
  });

  it.each([
    ['ru', 'Имя и фамилия ребенка', /имя и фамилию ребенка латиницей/],
    ['en', "Child's first and last name", /first and last names in Latin letters/],
  ] as const)('подсказка привязана к полю имени (%s)', (language, label, help) => {
    setLangForTests(language);
    try {
      render(<TrialForm startOpen />);
      expect(screen.getByRole('textbox', { name: label })).toHaveAccessibleDescription(help);
    } finally { setLangForTests('ru'); }
  });

  it('известная ошибка показывается прежним понятным текстом', async () => {
    fake.rpc.lead_submit_app = () => ({ error: { message: 'bad phone' } });
    render(<TrialForm startOpen />);
    fill();
    submit();
    expect(await screen.findByText('Проверьте телефон: цифры, можно с «+».')).toBeInTheDocument();
  });

  it('отклоненный Promise: «Нет связи», кнопка доступна, повтор отправляет заявку', async () => {
    fake.rpc.lead_submit_app = () => Promise.reject(new TypeError('Failed to fetch'));
    render(<TrialForm startOpen />);
    fill();
    submit();
    expect(await screen.findByText(/Нет связи/)).toBeInTheDocument();
    noRaw();
    expect(screen.getByRole('button', { name: 'Отправить заявку' })).toBeEnabled();
    expect(screen.getByText('Анна')).toBeInTheDocument(); // введенное не потеряно
    fake.rpc.lead_submit_app = () => null;
    submit();
    expect(await screen.findByText('Заявка отправлена')).toBeInTheDocument();
    expect(fake.rpcCalls('lead_submit_app')).toHaveLength(2);
  });

  it('неизвестная ошибка базы: общий текст без сырого сообщения, повтор возможен', async () => {
    fake.rpc.lead_submit_app = () => ({ error: { message: 'permission denied for function lead_submit_app (SQLSTATE 42501)' } });
    render(<TrialForm startOpen />);
    fill();
    submit();
    expect(await screen.findByText('Не удалось выполнить действие. Попробуйте еще раз.')).toBeInTheDocument();
    noRaw();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Отправить заявку' })).toBeEnabled());
  });
});

describe('Путь семьи', () => {
  it('правка сохраняет остальные поля и требует нового согласия для отправки', async () => {
    fake.rpc.lead_submit_app = () => null;
    render(<TrialForm startOpen />);
    fill();
    fireEvent.click(screen.getByText('Изменить данные ребенка'));
    expect(screen.getByLabelText('Имя и фамилия ребенка')).toHaveValue('Ivan Petrov');
    const branch = screen.getByRole<HTMLSelectElement>('combobox').options[1].value;
    fireEvent.change(screen.getByRole('combobox'), { target: { value: branch } });
    fireEvent.click(screen.getByText('К контактам'));
    expect(screen.getByLabelText('Телефон')).toHaveValue('+995555123456');
    fireEvent.change(screen.getByLabelText('Телефон'), { target: { value: '--------' } });
    expect(screen.getByText('Проверить заявку')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Телефон'), { target: { value: '+995555123457' } });
    fireEvent.click(screen.getByText('Проверить заявку'));
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(screen.getByText('Отправить заявку')).toBeDisabled();
    expect(fake.rpcCalls('lead_submit_app')).toHaveLength(0);
    fireEvent.click(screen.getByRole('checkbox'));
    submit();
    await screen.findByText('Заявка отправлена');
    expect(fake.rpcCalls('lead_submit_app')).toEqual([expect.objectContaining({ wish: 'Филиал: ' + branch, phone: '+995555123457' })]);
  });

  it('пока идет отправка, повтор заблокирован. Для второго ребенка нужны новые данные и согласие', async () => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    fake.rpc.lead_submit_app = () => pending;
    render(<TrialForm startOpen />);
    fill();
    submit();
    expect(screen.getByText('Отправляем заявку…')).toBeDisabled();
    fireEvent.click(screen.getByText('Отправляем заявку…'));
    finish();
    fireEvent.click(await screen.findByText('Заявка на другого ребенка'));
    expect(screen.getByLabelText('Имя и фамилия ребенка')).toHaveValue('');
    expect(screen.getByLabelText('Год рождения ребенка')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Имя и фамилия ребенка'), { target: { value: 'Ирина Петрова' } });
    fireEvent.change(screen.getByLabelText('Год рождения ребенка'), { target: { value: String(YEAR - 6) } });
    fireEvent.click(screen.getByText('К контактам'));
    expect(screen.getByLabelText('Ваше имя')).toHaveValue('Анна');
    fireEvent.click(screen.getByText('Проверить заявку'));
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(fake.rpcCalls('lead_submit_app')).toHaveLength(1);
  });
});

it('повтор потерянного ответа сохраняет ключ, новая заявка после отзыва получает другой', async () => {
  fake.rpc.lead_submit_trial = () => Promise.reject(new TypeError('Failed to fetch'));
  const first = render(<TrialForm startOpen journey />);
  fill();
  submit();
  await screen.findByRole('alert');
  fake.rpc.lead_submit_trial = () => 'trial';
  submit();
  await screen.findByText('Заявка отправлена');
  const prior = fake.rpcCalls('lead_submit_trial') as { req: string }[];
  expect(prior).toHaveLength(2);
  expect(prior[0].req).toBeTruthy();
  expect(prior[0].req).toBe(prior[1].req);
  first.unmount();
  render(<TrialForm startOpen journey restartFrom="closed-trial" />);
  fill();
  submit();
  await screen.findByText('Заявка отправлена');
  expect((fake.rpcCalls('lead_submit_trial')[2] as {req: string}).req).not.toBe(prior[0].req);
});

it('ответ на уже закрытую заявку не показывает ложную отправку', async () => {
  fake.rpc.lead_submit_trial = () => ({ id: 'closed-trial', closed: true });
  render(<TrialForm startOpen journey />);
  fill();
  submit();
  expect(await screen.findByText('Эта заявка уже закрыта. Откройте «Мои заявки» и подайте новую заявку.')).toBeInTheDocument();
  expect(screen.queryByText('Заявка отправлена')).toBeNull();
});
