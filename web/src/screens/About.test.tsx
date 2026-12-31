import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import About from './About';

describe('«О клубе» для гостя', () => {
  const open = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));

  it('действующая семья переходит к выбору роли без заявки', () => {
    let choosing = false;
    render(<About role="guest" onChangeRole={() => { choosing = true; }} />);
    open(/^Выбрать роль/);
    expect(choosing).toBe(true);
    expect(fake.rpcCalls('lead_submit_trial')).toHaveLength(0);
  });

  it('главный экран: плитки разделов, запись на пробную и канал', () => {
    render(<About role="guest" onChangeRole={() => undefined} />);
    expect(screen.getByText('2–9 января · Hotel Surami')).toBeInTheDocument();
    for (const t of [/Winter Camp 2027/, /^Все филиалы/, /^Чемпионаты/, /^Индивидуальные/, /^Вратарские/]) {
      expect(screen.getByRole('button', { name: t })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'Записаться на пробную' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Наш канал/ })).toHaveAttribute('href', 'https://t.me/fc_kickstart_tbs');
    // подробности спрятаны в разделах, а не на главном экране
    expect(screen.queryByText(/525 GEL вместо 620/)).toBeNull();
  });

  it('гость не видит экипировку, родитель видит все плитки гостя (#234)', () => {
    const { unmount } = render(<About role="guest" onChangeRole={() => undefined} />);
    expect(screen.queryByRole('button', { name: /^Экипировка/ })).toBeNull();
    unmount();
    render(<About role="parent" onChangeRole={() => undefined} onBack={() => undefined} />);
    expect(screen.getByRole('button', { name: /^Экипировка/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Все филиалы/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Сменить роль/ })).toBeNull();
  });

  it('гостю открываются материалы клуба и возвращаются назад', async () => {
    fake.db.club_articles = [];
    render(<About role="guest" onChangeRole={() => undefined} />);
    open(/^Материалы клуба/);
    expect(await screen.findByRole('heading', { name: 'Материалы клуба' })).toBeInTheDocument();
    expect(await screen.findByText('Материалы скоро появятся')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByRole('button', { name: /^Материалы клуба/ })).toBeInTheDocument();
  });

  it('раздел «Филиалы» и возврат назад', () => {
    render(<About role="guest" onChangeRole={() => undefined} />);
    open(/^Все филиалы/);
    expect(screen.getByRole('heading', { name: 'Филиалы' })).toBeInTheDocument();
    expect(screen.getByText('Red Garden')).toBeInTheDocument();
    const maps = screen.getAllByRole('link', { name: 'Открыть на карте' });
    expect(maps).toHaveLength(3);
    expect(maps[0]).toHaveAttribute('href', 'https://www.google.com/maps?q=41.724328,44.755409');
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByRole('button', { name: /^Все филиалы/ })).toBeInTheDocument();
  });

  it('чемпионаты, индивидуальные, вратарские, экипировка и сборы открываются отдельно', () => {
    render(<About role="guest" onChangeRole={() => undefined} />);
    const back = () => fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    open(/^Чемпионаты/);
    expect(screen.getByRole('heading', { name: 'Чемпионаты сезона 2026/27' })).toBeInTheDocument();
    expect(screen.getByText('Tbilisi Challenge Cup')).toBeInTheDocument();
    back();
    open(/^Индивидуальные/);
    expect(screen.getByRole('heading', { name: 'Индивидуальные тренировки' })).toBeInTheDocument();
    expect(screen.getByText('Суббота — 19:00')).toBeInTheDocument();
    back();
    open(/^Вратарские/);
    expect(screen.getByRole('heading', { name: 'Вратарские тренировки' })).toBeInTheDocument();
    back();
    open(/Winter Camp 2027/);
    // одна лента секций без вкладок, содержание из презентации Surami (docs/CAMP_GUEST_SECTION_ACCEPTANCE.md, условия 2-8)
    expect(screen.queryByRole('tab')).toBeNull();
    for (const h of ['Новый год в Сурами', 'Тренировочная программа', 'Hotel Surami', 'Программа по возрастам', 'Жизнь команды', 'Для всей семьи', 'Результат и опыт', 'Участие и стоимость']) {
      expect(screen.getAllByText(h).length).toBeGreaterThan(0);
    }
    for (const h of ['Зимняя атмосфера. Футбольный характер.', '7 дней в режиме футболиста', 'Все для тренировок и восстановления', 'Каждому возрасту — свои задачи', 'Не только тренировки', 'Ребенок — в команде. Родители — рядом.', 'Больше, чем неделя футбола', 'Выберите свой формат поездки']) {
      expect(screen.getByRole('heading', { name: h })).toBeInTheDocument();
    }
    for (const g of ['U6–7', 'U8–U9', 'U10–U11', 'U12–U13']) expect(screen.getByText(g)).toBeInTheDocument();
    expect(screen.getByText('U6–U13', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('1 350 GEL')).toBeInTheDocument();
    expect(screen.getByText('3 100 GEL')).toBeInTheDocument();
    expect(screen.getByText(/Бронь — 500 GEL до 5 декабря/)).toBeInTheDocument();
    expect(screen.getByText(/Полная оплата — до 20 декабря/)).toBeInTheDocument();
    expect(screen.getByText('проведенных сборов')).toBeInTheDocument();
    expect(screen.getByText('участников')).toBeInTheDocument();
    // правка Павла 24.11 (отменяет прежнюю правку 5): внизу кнопка к чату администратора, как у рассрочки
    const ask = screen.getByRole('link', { name: 'Остались вопросы? Написать администратору' });
    expect(ask).toHaveAttribute('href', expect.stringContaining('fc_kickstart_tbs_admin'));
    expect(ask.className).toContain('ks-btn');
    expect(screen.queryByText(/Запись открыта/)).toBeNull();
    // старых сборов нет нигде на странице
    const text = document.body.textContent ?? '';
    for (const bad of ['Уреки', 'Kolkhida', '3–10 января', '1 500 GEL', '2 500 GEL', 'футболка', 'Сауна']) expect(text).not.toContain(bad);
    for (const img of Array.from(document.querySelectorAll('img'))) expect(img.getAttribute('src') ?? '').not.toMatch(/camp-(resort|garden|sunset|play|room[123]|class|fields|shirt)\b/);
  });

  it('родитель: кнопка «Записаться» в карточке Winter Camp сразу открывает единственный сбор без списка', async () => {
    // my_children is authoritative; a legacy link alone must not expose a child.
    fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Алексей Петров', group_id: null, group_name: 'U10-A', status: 'active' }];
    fake.db.player_guardians = [{ player_id: 'p9', user_id: 'u', consent_revoked_at: null, players: { id: 'p9', full_name: 'Чужой ребенок', club_id: 'club1', status: 'active' } }];
    fake.db.players = [{ id: 'p1', club_id: 'club1', status: 'active' }, { id: 'p9', club_id: 'club1', status: 'active' }];
    fake.db.camps = [{ id: 'c1', club_id: 'club1', name: 'Зимний лагерь', location: null, starts_on: '2027-01-02', ends_on: '2027-01-09', booking_fee: 0, booking_deadline: null, full_payment_deadline: null, active: true }];
    render(<About role="parent" cabinet onChangeRole={() => undefined} />);
    open(/Winter Camp 2027/);
    fireEvent.click(screen.getByRole('button', { name: 'Записаться' }));
    // Заголовок есть и во временной загрузке, поэтому ждем устойчивый признак загруженной карточки — имя ребенка.
    await waitFor(() => expect(screen.getByRole('heading', { name: /Алексей Петров/ })).toBeInTheDocument());
    expect(fake.rpcCalls('my_children').length).toBeGreaterThan(0);
    expect(screen.queryByText('Чужой ребенок')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Зимний лагерь' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Сборы' })).toBeNull();
  });

  it('гость: в карточке Winter Camp кнопки «Записаться» нет, запись через чат администратора', () => {
    render(<About role="guest" onChangeRole={() => undefined} />);
    open(/Winter Camp 2027/);
    expect(screen.queryByRole('button', { name: 'Записаться' })).toBeNull();
  });

  it('экипировка: живые карточки, цены и размеры, возврат к списку', async () => {
    fake.db.equipment_catalog = [
      { kit: 'Тренировочная форма', price: 111, valid_from: '2020-01-01' },
      { kit: 'Тренировочная форма', price: 100, valid_from: '2019-01-01' },
      { kit: 'Тренировочная форма', price: 999, valid_from: '2999-01-01' },
      { kit: 'Спортивный костюм', price: 155, valid_from: '2020-01-01' },
      { kit: 'Термобель\u0451', price: 90, valid_from: '2020-01-01' },
      { kit: 'Шапка', price: 35, valid_from: '2020-01-01' },
      { kit: 'Новая позиция', price: 22, valid_from: '2020-01-01' },
    ];
    fake.rpc.eq_kit_sizes = () => [
      { kit: 'Спортивный костюм', size: '128', sort: 1 },
      { kit: 'Спортивный костюм', size: '134', sort: 2 },
      { kit: 'Шапка', size: 'Единый', sort: 1 },
    ];
    render(<About role="parent" onChangeRole={() => undefined} />);
    open(/^Экипировка/);
    expect(await screen.findByRole('button', { name: /Тренировочная форма.*111 GEL/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Дождевик/ })).toBeNull();
    expect(screen.queryByText('525 GEL')).toBeNull();
    expect(screen.queryByText(/620 GEL/)).toBeNull();
    expect(screen.getByRole('button', { name: /Шапка.*35 GEL/ }).querySelector('img')).toHaveAttribute('src', '/img/kit-beanie.jpg');
    expect(screen.getByRole('button', { name: /Термобель\u0451.*90 GEL/ }).querySelector('img')).toHaveAttribute('src', '/img/kit-thermal.jpg');
    open(/Спортивный костюм/);
    expect(screen.getByRole('heading', { name: 'Спортивный костюм' })).toBeInTheDocument();
    expect(await screen.findByText('128 / 134')).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: '128' })).toBeInTheDocument();
    expect(screen.queryByRole('rowheader', { name: '140' })).toBeNull();
    expect(screen.getByText(/Допуск ±1 см/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    open(/Шапка.*35 GEL/);
    expect(await screen.findByText('Один размер для всех')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    open(/Новая позиция/);
    expect(screen.getByRole('heading', { name: 'Новая позиция' })).toBeInTheDocument();
    expect(screen.getByText('22 GEL')).toBeInTheDocument();
    expect(await screen.findByText('Размеры не заданы')).toBeInTheDocument();
    expect(screen.queryByText('Материалы')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByRole('button', { name: /^Экипировка/ })).toBeInTheDocument();
    expect(fake.rpcCalls('eq_parent_create_order')).toHaveLength(0);
  });

  it('экипировка: ошибка каталога не выдает статические цены, повтор загружает актуальный список', async () => {
    fake.db.equipment_catalog = [{ kit: 'Шапка', price: 35, valid_from: '2020-01-01' }];
    fake.errorsNext.equipment_catalog = 'network';
    render(<About role="parent" onChangeRole={() => undefined} />);
    open(/^Экипировка/);
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить каталог экипировки.');
    expect(screen.queryByRole('button', { name: /Шапка/ })).toBeNull();
    expect(screen.queryByText(/620 GEL/)).toBeNull();
    open('Повторить');
    expect(await screen.findByRole('button', { name: /Шапка.*35 GEL/ })).toBeInTheDocument();
  });

  it('экипировка: успешно загруженный пустой каталог не показывает старый ассортимент', async () => {
    fake.db.equipment_catalog = [];
    render(<About role="parent" onChangeRole={() => undefined} />);
    open(/^Экипировка/);
    expect(await screen.findByText('В каталоге пока нет товаров')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Спортивный костюм/ })).toBeNull();
    expect(screen.queryByText(/525 GEL/)).toBeNull();
  });

  it('экипировка: не подставляет старые размеры при ошибке, гостю каталог не запрашивается', async () => {
    const { unmount } = render(<About role="guest" onChangeRole={() => undefined} />);
    expect(screen.queryByRole('button', { name: /^Экипировка/ })).toBeNull();
    expect(fake.rpcCalls('eq_kit_sizes')).toHaveLength(0);
    unmount();
    fake.db.equipment_catalog = [{ kit: 'Спортивный костюм', price: 155, valid_from: '2020-01-01' }];
    fake.rpc.eq_kit_sizes = () => ({ error: { message: 'network' } });
    render(<About role="parent" onChangeRole={() => undefined} />);
    open(/^Экипировка/);
    fireEvent.click(await screen.findByRole('button', { name: /Спортивный костюм/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Размеры пока недоступны');
    expect(screen.queryByRole('rowheader', { name: '128' })).toBeNull();
    fake.rpc.eq_kit_sizes = () => [{ kit: 'Спортивный костюм', size: '128', sort: 1 }];
    open('Повторить');
    expect(await screen.findByRole('rowheader', { name: '128' })).toBeInTheDocument();
  });

  it('кнопки «Записаться» ведут в чат администратора', () => {
    render(<About role="guest" onChangeRole={() => undefined} />);
    open(/^Индивидуальные/);
    const sign = screen.getAllByRole('link', { name: /Записаться$/ });
    expect(sign.length).toBeGreaterThanOrEqual(1);
    sign.forEach(a => expect(a).toHaveAttribute('href', 'https://t.me/fc_kickstart_tbs_admin'));
  });

  it('заявка на пробную: отправка только с согласием, данные уходят в базу', async () => {
    fake.rpc.lead_submit_trial = () => 'lead-1';
    render(<About role="guest" onChangeRole={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Записаться на пробную' }));
    fireEvent.change(screen.getByLabelText('Имя и фамилия ребенка'), { target: { value: 'Иван Петров' } });
    fireEvent.change(screen.getByLabelText('Год рождения ребенка'), { target: { value: String(new Date().getFullYear() - 8) } });
    fireEvent.change(screen.getByLabelText('Удобный филиал'), { target: { value: 'Isani' } });
    open('К контактам');
    fireEvent.change(screen.getByLabelText('Ваше имя'), { target: { value: 'Мама' } });
    fireEvent.change(screen.getByLabelText('Телефон'), { target: { value: '+995 555 12 34 56' } });
    open('Проверить заявку');
    const send = screen.getByRole('button', { name: 'Отправить заявку' });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(send).toBeEnabled();
    fireEvent.click(send);
    expect(await screen.findByText('Заявка отправлена')).toBeInTheDocument();
    expect(fake.rpcCalls('lead_submit_trial')).toEqual([{ req: expect.any(String), parent: 'Мама', child: 'Иван Петров', byear: new Date().getFullYear() - 8, phone: '+995 555 12 34 56', wish: 'Филиал: Isani', consent: true }]);
  });

  it('ребенок кнопки записи на пробную не видит (#235)', () => {
    render(<About role="child" onChangeRole={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Записаться на пробную' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Все филиалы/ })).toBeInTheDocument();
  });

  it('лимит заявок: понятное сообщение', async () => {
    fake.rpc.lead_submit_trial = () => ({ error: { message: 'too many leads' } });
    render(<About role="guest" onChangeRole={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Записаться на пробную' }));
    fireEvent.change(screen.getByLabelText('Имя и фамилия ребенка'), { target: { value: 'Иван Петров' } });
    fireEvent.change(screen.getByLabelText('Год рождения ребенка'), { target: { value: String(new Date().getFullYear() - 8) } });
    open('К контактам');
    fireEvent.change(screen.getByLabelText('Ваше имя'), { target: { value: 'Мама' } });
    fireEvent.change(screen.getByLabelText('Телефон'), { target: { value: '+995 555 12 34 56' } });
    open('Проверить заявку');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Отправить заявку' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Сегодня уже отправлено три заявки'));
  });

  it('сборы: новогоднее предложение с рассрочкой 500/450/400, плакатом и ссылкой на тренера', () => {
    render(<About role="guest" onChangeRole={() => undefined} />);
    open(/Winter Camp 2027/);
    expect(screen.getByText('Рассрочка на 3 месяца без процентов и переплат')).toBeInTheDocument();
    expect(screen.getByAltText('Новогоднее предложение: рассрочка на три месяца')).toHaveAttribute('src', '/img/camp-promo.jpg');
    for (const t of ['500 GEL · до 10 декабря', '450 GEL · до 10 января', '400 GEL · до 10 февраля']) expect(screen.getByText(t)).toBeInTheDocument();
    expect(screen.getByText('Итого: 1 350 GEL — никаких переплат')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Для оформления рассрочки напишите @coach_siordia' })).toHaveAttribute('href', 'https://t.me/coach_siordia');
    // общие сроки сборов не затронуты
    expect(screen.getByText(/Полная оплата — до 20 декабря/)).toBeInTheDocument();
  });
});

describe('#1220 одна кнопка записи и «Мои заявки»', () => {
  const trial = { id: 't1', stage: 'initial', revision: 1, full_name: 'Test Kid', birth_year: 2017, group_name: null, starts_at: null, instructions: null, applicant_name: null, applicant_birth: null, link_state: null };
  const open = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));
  const settled = () => waitFor(() => expect(fake.rpcCalls('my_trials').length).toBeGreaterThan(0));

  it('у гостя без заявок одна кнопка записи, ссылки на заявки нет', async () => {
    fake.rpc.my_trials = () => [];
    render(<About role="guest" onChangeRole={() => undefined} />);
    await settled();
    expect(screen.getAllByRole('button', { name: 'Записаться на пробную' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Пробные тренировки' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Мои заявки' })).toBeNull();
    expect(screen.queryByText('Не удалось проверить ваши заявки')).toBeNull();
    expect(screen.getByRole('link', { name: 'Написать администратору' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Выбрать роль/ })).toBeInTheDocument();
  });

  it('с заявкой появляется «Мои заявки», список без второй основной кнопки', async () => {
    fake.rpc.my_trials = () => [trial];
    render(<About role="guest" onChangeRole={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Мои заявки' }));
    expect(await screen.findByRole('heading', { name: 'Мои заявки' })).toBeInTheDocument();
    await screen.findByText('Test Kid · 2017');
    expect(screen.queryByRole('button', { name: 'Записаться на пробную' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Записать еще одного ребенка' })).toBeInTheDocument();
  });

  it('ошибка проверки не превращается в «заявок нет» и повторяется', async () => {
    fake.rpc.my_trials = () => ({ error: { message: 'forbidden', code: '42501' } });
    render(<About role="guest" onChangeRole={() => undefined} />);
    expect(await screen.findByText('Не удалось проверить ваши заявки')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Мои заявки' })).toBeNull();
    fake.rpc.my_trials = () => [trial];
    open('Повторить');
    expect(await screen.findByRole('button', { name: 'Мои заявки' })).toBeInTheDocument();
    expect(screen.queryByText('Не удалось проверить ваши заявки')).toBeNull();
  });

  it('после отправки заявки и возврата назад ссылка появляется', async () => {
    fake.rpc.my_trials = () => [];
    fake.rpc.lead_submit_trial = () => { fake.rpc.my_trials = () => [trial]; return 'lead-1'; };
    render(<About role="guest" onChangeRole={() => undefined} />);
    await settled();
    open('Записаться на пробную');
    fireEvent.change(screen.getByLabelText('Имя и фамилия ребенка'), { target: { value: 'Иван Петров' } });
    fireEvent.change(screen.getByLabelText('Год рождения ребенка'), { target: { value: String(new Date().getFullYear() - 8) } });
    open('К контактам');
    fireEvent.change(screen.getByLabelText('Ваше имя'), { target: { value: 'Мама' } });
    fireEvent.change(screen.getByLabelText('Телефон'), { target: { value: '+995 555 12 34 56' } });
    open('Проверить заявку');
    fireEvent.click(screen.getByRole('checkbox'));
    open('Отправить заявку');
    await screen.findByText('Заявка отправлена');
    fireEvent.click(screen.getAllByRole('button', { name: 'Назад' })[0]);
    expect(await screen.findByRole('button', { name: 'Мои заявки' })).toBeInTheDocument();
  });

  it('кабинет родителя: записи нет, свои заявки только при подтвержденной заявке и без новой записи', async () => {
    fake.rpc.my_trials = () => [trial];
    render(<About role="parent" cabinet onChangeRole={() => undefined} onBack={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Мои заявки' }));
    await screen.findByText('Test Kid · 2017');
    expect(screen.queryByRole('button', { name: 'Записаться на пробную' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Записать еще одного ребенка' })).toBeNull();
  });

  it('ребенку заявки не проверяются и не показываются', async () => {
    fake.rpc.my_trials = () => [trial];
    render(<About role="child" onChangeRole={() => undefined} />);
    await new Promise(r => setTimeout(r, 0));
    expect(fake.rpcCalls('my_trials')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Мои заявки' })).toBeNull();
  });
});
