import { afterEach, describe, expect, it, vi } from 'vitest';
import { EN } from './en';
import { KA } from './ka';
import { monthForParents, monthYear, monthYearInText } from '../lib/monthYear';
import { updatedLabel } from '../lib/paymentInfo';
import { applyDocumentLang, lang, locale, relaunch, setLangForTests, tr, trn } from './index';

// Условия приемки: docs/I18N_ACCEPTANCE.md
const SOURCES = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../**/*.test.ts', '!../**/*.test.tsx', '!./en.ts', '!./ka.ts', '!./index.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** Ключи tr() из исходников: русский текст как он записан в кавычках. */
const keysIn = (src: string) => [...src.matchAll(/\btr\('((?:[^'\\]|\\.)*)'/g)].map(m => m[1].replace(/\\'/g, "'").replace(/\\u00a0/g, ' ').replace(/\\\\/g, '\\'));

type TgWindow = { Telegram?: { WebApp?: { initDataUnsafe?: { user?: { language_code?: string } } } } };
const setTelegramLang = (code: string | undefined) => {
  (window as unknown as TgWindow).Telegram = code === undefined ? undefined : { WebApp: { initDataUnsafe: { user: { language_code: code } } } };
};

afterEach(() => {
  setLangForTests(null);
  setTelegramLang(undefined);
  window.localStorage.removeItem('ks.lang');
  window.history.replaceState(null, '', '/');
});

describe('язык интерфейса', () => {
  it('Я1: без Telegram (веб-версия, тесты) интерфейс русский', () => {
    expect(lang()).toBe('ru');
    expect(tr('Расписание')).toBe('Расписание');
    expect(locale()).toBe('ru-RU');
  });

  it('Я2: язык Telegram не русский — английский; русский — русский', () => {
    setTelegramLang('en');
    expect(lang()).toBe('en');
    expect(tr('Расписание')).toBe('Schedule');
    setTelegramLang('ka');
    expect(lang()).toBe('ka');
    setTelegramLang('de');
    expect(lang()).toBe('en');
    setTelegramLang('ru');
    expect(lang()).toBe('ru');
    setTelegramLang('');
    expect(lang()).toBe('ru');
  });

  it('Я3: ?lang=en включает английский и запоминается на устройстве, ?lang=ru возвращает русский', () => {
    window.history.replaceState(null, '', '/?lang=en');
    expect(lang()).toBe('en');
    window.history.replaceState(null, '', '/');
    expect(lang()).toBe('en');
    window.history.replaceState(null, '', '/?lang=ru');
    setTelegramLang('en');
    expect(lang()).toBe('ru');
  });

  it('Я4: подстановки и строка без перевода', () => {
    setLangForTests('en');
    expect(tr('Мест: {left}', { left: 3 })).toBe('Places: 3');
    expect(tr('Строка без перевода {n}', { n: 1 })).toBe('Строка без перевода 1');
    setLangForTests('ru');
    expect(tr('Мест: {left}', { left: 3 })).toBe('Мест: 3');
  });

  it('Я5: число со словом', () => {
    const w = (n: number) => trn(n, ['матч', 'матча', 'матчей'], ['match', 'matches']);
    expect([1, 2, 5, 11, 21, 22].map(w)).toEqual(['матч', 'матча', 'матчей', 'матчей', 'матч', 'матча']);
    setLangForTests('en');
    expect([1, 2, 21].map(w)).toEqual(['match', 'matches', 'matches']);
  });
});

describe('грузинский язык', () => {
  it('Я24: ?lang=ka включает грузинский: перевод из ka.ts, без перевода — английский, без английского — русский', () => {
    window.history.replaceState(null, '', '/?lang=ka');
    expect(lang()).toBe('ka');
    expect(tr('Расписание')).toBe(KA['Расписание']);
    expect(tr('Расписание')).toMatch(/[\u10D0-\u10FF]/);
    expect(tr('Мест: {left}', { left: 3 })).toBe(KA['Мест: {left}'].replace('{left}', '3'));
    expect(tr('Строка без перевода {n}', { n: 1 })).toBe('Строка без перевода 1');
    expect(locale()).toBe('ka-GE');
    window.history.replaceState(null, '', '/');
    expect(lang()).toBe('ka');
  });

  it('Я25: число со словом по-грузински всегда в единственном числе, без грузинского слова — английское', () => {
    setLangForTests('ka');
    expect([1, 2, 5].map(n => trn(n, ['игрок', 'игрока', 'игроков'], ['player', 'players'], 'მოთამაშე'))).toEqual(['მოთამაშე', 'მოთამაშე', 'მოთამაშე']);
    expect([1, 2].map(n => trn(n, ['матч', 'матча', 'матчей'], ['match', 'matches']))).toEqual(['match', 'matches']);
  });

  it('Я26: переключатель предлагает три языка, выбор грузинского запоминается', async () => {
    const { render, screen, fireEvent, within } = await import('@testing-library/react');
    const { default: LangSwitch } = await import('../ui/LangSwitch');
    const open = vi.fn();
    render(<LangSwitch open={open} />);
    expect(within(screen.getByRole('group')).getAllByRole('button').map(t => t.textContent)).toEqual(['Русский', 'English', 'ქართული']);
    fireEvent.click(screen.getByRole('button', { name: 'ქართული' }));
    expect(window.localStorage.getItem('ks.lang')).toBe('ka');
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('словарь: страж', () => {
  it('Я6: у каждой строки tr() в приложении есть английский перевод', () => {
    const missing = Object.entries(SOURCES).flatMap(([path, src]) => keysIn(src).filter(k => !(k in EN)).map(k => `${path}: ${k}`));
    expect(missing).toEqual([]);
  });

  it('Я7: переводы на английском, с теми же подстановками и пробелами по краям', () => {
    const bad = Object.entries(EN).filter(([ru, en]) => {
      const ph = (s: string) => [...s.matchAll(/\{\w+\}/g)].map(m => m[0]).sort().join();
      return !en.trim() || /[\u0400-\u04FF]/.test(en) || ph(ru) !== ph(en) || /^\s/.test(ru) !== /^\s/.test(en) || /\s$/.test(ru) !== /\s$/.test(en);
    });
    expect(bad).toEqual([]);
  });

  it('Я27: у каждой строки английского словаря есть грузинская, с теми же подстановками и пробелами по краям', () => {
    expect(Object.keys(EN).filter(k => !(k in KA))).toEqual([]);
    expect(Object.keys(KA).filter(k => !(k in EN))).toEqual([]);
    // «или» в подсказке скидки остается русским: так это слово набирается в поле (equipmentDiscount.ts)
    const bad = Object.entries(KA).filter(([ru, ka]) => {
      const ph = (s: string) => [...s.matchAll(/\{\w+\}/g)].map(m => m[0]).sort().join();
      return !ka.trim() || /[\u0400-\u04FF]/.test(ka.replace(/«или»/g, '')) || ph(ru) !== ph(ka) || /^\s/.test(ru) !== /^\s/.test(ka) || /\s$/.test(ru) !== /\s$/.test(ka);
    });
    expect(bad).toEqual([]);
  });
});

describe('экран на английском', () => {
  it('Я8: строка результата матча без счета и участие ребенка показываются по-английски', async () => {
    const { render, screen } = await import('@testing-library/react');
    const { default: MatchResultRow } = await import('../ui/MatchResultRow');
    setLangForTests('en');
    render(<MatchResultRow title="FC Test" meta="12.12" gf={null} ga={null} kids={[{ status: 'played', goals: 2 }]} />);
    expect(screen.getByText('No score')).toBeInTheDocument();
    expect(screen.getByText(/goals: 2/)).toBeInTheDocument();
  });

  it('Я9: тренер: ошибки сервера, баллы и способ оплаты по-английски, а в базу уходит русское значение', async () => {
    const { coachError, plural } = await import('../lib/coach');
    setLangForTests('en');
    expect(coachError('match not found')).toBe('Match not found.');
    expect(plural(1)).toBe('point');
    expect(plural(5)).toBe('points');
    const { default: TrainerStaffSrc } = await import('../screens/TrainerStaff?raw');
    expect(TrainerStaffSrc).toMatch(/<option value="Тренер">\{tr\('Тренер'\)\}<\/option>/);
    setLangForTests('ru');
    expect(coachError('match not found')).toBe('Матч не найден.');
    expect(plural(5)).toBe('баллов');
  });
  it('Я10: переключатель языка запоминает выбор на устройстве, перезапускает экран по адресу без ?lang', async () => {
    const { render, screen, fireEvent, within } = await import('@testing-library/react');
    const { default: LangSwitch } = await import('../ui/LangSwitch');
    setLangForTests(null);
    window.localStorage.removeItem('ks.lang');
    window.history.replaceState(null, '', '/?lang=ru&x=1'); // адрес для теста; приложение историю здесь не трогает
    const open = vi.fn();
    const view = render(<LangSwitch open={open} />);
    expect(screen.getByRole('button', { name: 'Русский' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(window.localStorage.getItem('ks.lang')).toBe('en');
    expect(open).toHaveBeenCalledWith(`${window.location.origin}/?x=1`);
    window.history.replaceState(null, '', '/?x=1');
    expect(lang()).toBe('en');
    view.unmount();
    render(<LangSwitch open={open} />);
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(open).toHaveBeenCalledTimes(1);
    window.localStorage.removeItem('ks.lang');
    window.history.replaceState(null, '', '/');
  });

  it('Я15: смена языка перезагружает страницу и при том же адресе (Telegram: адрес с #tgWebAppData)', async () => {
    const same = `${window.location.origin}/#tgWebAppData=x`;
    const replaceState = vi.fn();
    const reload = vi.fn();
    const assign = vi.fn();
    relaunch(same, { replaceState }, { reload, replace: assign });
    expect(replaceState).toHaveBeenCalledWith(null, '', same);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(assign).not.toHaveBeenCalled(); // replace на тот же адрес с # страницу не перезагружает
    const { render, screen, fireEvent, within } = await import('@testing-library/react');
    const { default: LangSwitch } = await import('../ui/LangSwitch');
    render(<LangSwitch open={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
  });
  it('Я16: карточка игрока у родителя (вид, фото, публичная ссылка, оборот) без русского текста вне tr()', async () => {
    const files = ['../screens/PlayerCardImage.tsx', '../screens/PlayerCardLink.tsx', '../screens/CardBackView.tsx', '../screens/PhotoFrame.tsx', '../lib/photoPrepare.ts', '../lib/cutoutMask.ts'];
    for (const f of files) {
      const src = SOURCES[f];
      expect(src, f).toBeTruthy();
      const rest = src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/\btr\('(?:[^'\\]|\\.)*'/g, '');
      expect(rest.match(/[А-Яа-я][^\n]*/g) ?? [], f).toEqual([]);
    }
    expect(SOURCES['../screens/PlayerCardImage.tsx']).toContain('{tr(t.label)}');
    setLangForTests('en');
    expect(['Классика', 'Динамика', 'Премиум'].map(x => tr(x))).toEqual(['Classic', 'Dynamic', 'Premium']);
    expect(tr('Что показывать')).toBe('What to show');
    const { ledgerLabel, monthLabel } = await import('../lib/pointsLedger');
    expect(monthLabel('2026-12')).toBe('December 2026');
    expect(ledgerLabel({ source_type: 'group_session', components: {} } as never).title).toBe('Training — attended');
  });
  it('Я17: экраны владельца и передача наличных без русского текста вне tr(); значения способа оплаты из базы не переводятся', () => {
    const files = ['OwnerBudget', 'OwnerDirections', 'OwnerExpenses', 'OwnerIncome', 'OwnerOtherIncome', 'OwnerPayRates', 'OwnerReport', 'OwnerSalaries', 'OwnerEventRates', 'CashHandover'].map(n => `../screens/${n}.tsx`);
    for (const f of files) {
      const src = SOURCES[f];
      expect(src, f).toBeTruthy();
      const rest = src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/\btr\('(?:[^'\\]|\\.)*'/g, '')
        // значения способа оплаты, которые хранятся в базе: подпись идет через tr(), само значение остается русским
        .replace(/'(Наличные|Перевод)'|"(Наличные|Перевод)"/g, '');
      expect(rest.match(/[А-Яа-я][^\n]*/g) ?? [], f).toEqual([]);
    }
    expect(SOURCES['../screens/OwnerBudget.tsx']).toContain('<PaymentMethodOptions />');
    setLangForTests('en');
    expect(tr('Наличные')).toBe('Cash');
    expect(tr('Закрыть {month}', { month: 'December' })).toBe('Close December');
    expect(tr('Передача от {who}', { who: tr('администратора') })).toBe('Handover from an admin');
    expect(tr('Отмены и возвраты')).toBe('Cancellations and refunds');
  });
  it('Я18: сборы, мероприятия, экипировка у админа и «К пошиву» без русского текста вне tr(); значения из базы не переводятся', () => {
    const files = ['Camps', 'CampSelfSignup', 'ClubEvents', 'Equipment', 'EquipmentCatalog', 'EquipmentNewOrder', 'EquipmentSewing'].map(n => `../screens/${n}.tsx`).concat(['../screens/equipmentOrder.ts', '../screens/EquipmentOrderView.tsx', '../screens/useEquipmentExport.ts', '../screens/useEquipmentPayments.tsx']);
    for (const f of files) {
      const src = SOURCES[f];
      expect(src, f).toBeTruthy();
      const rest = src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/\btr\('(?:[^'\\]|\\.)*'/g, '')
        // значения способа оплаты из базы и проверки по данным (названия вещей, буква группы) остаются русскими
        .replace(/'(Наличные|Перевод)'|"(Наличные|Перевод)"/g, '')
        .replace(/\/-\[A-Za-zА-Яа-я\]\$\//g, '')
        .replace(/\/гетр\|носк\/i/g, '');
      expect(rest.match(/[А-Яа-я][^\n]*/g) ?? [], f).toEqual([]);
    }
    expect(SOURCES['../screens/Camps.tsx']).toContain('<PaymentMethodOptions />');
    expect(SOURCES['../screens/ClubEvents.tsx']).toContain('<PaymentMethodOptions />');
    expect(SOURCES['../screens/useEquipmentPayments.tsx']).toContain('<PaymentMethodOptions />');
    expect(SOURCES['../screens/EquipmentCatalog.tsx']).toContain('{ oneSize: ONE_SIZE }');
    setLangForTests('en');
    expect(tr('Отправить {recipients} {x}', { recipients: 5, x: tr('получателям') })).toBe('Send to 5 recipients');
    expect(tr('К пошиву')).toBe('For sewing');
    expect(tr('Отмененные записи ({n})', { n: 2 })).toBe('Cancelled sign-ups (2)');
  });
  it('Я19: «О клубе», пробная запись, материалы, фото и настройки клуба без русского текста вне tr(); правила оплаты и значения по умолчанию не переводятся', () => {
    const files = ['../screens/About.tsx', '../screens/GuestHome.tsx', '../screens/TrialForm.tsx', '../screens/FirstWave.tsx', '../screens/AdminArticles.tsx', '../screens/ClubArticles.tsx', '../screens/AdminPhotos.tsx', '../ui/ArticleEditor.tsx', '../ui/preview.tsx', '../lib/photos.tsx', '../lib/articles.ts', '../lib/clubSettings.ts', '../lib/clubInfo.ts'];
    for (const f of files) {
      let src = SOURCES[f];
      expect(src, f).toBeTruthy();
      // правила оплаты утверждены владельцем дословно и остаются русскими
      if (f.endsWith('clubInfo.ts')) src = src.slice(0, src.indexOf('// Реквизиты и правила оплаты'));
      // tr() снимается до комментариев: внутри строк есть «http://»
      const rest = src
        .replace(/\btr\('(?:[^'\\]|\\.)*'/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        // значения по умолчанию в настройках экипировки — названия вещей из базы
        .replace(/def: '(?:[^'\\]|\\.)*'/g, '');
      expect(rest.match(/[А-Яа-я][^\n]*/g) ?? [], f).toEqual([]);
    }
    expect(SOURCES['../lib/clubInfo.ts']).toContain("title: '1. Абонементы'");
    expect(SOURCES['../screens/cash/paymentFields.tsx']).toContain('<PaymentMethodOptions />');
    setLangForTests('en');
    expect(tr('Записаться на пробную тренировку')).toBe('Sign up for a trial session');
    expect(tr('Не меньше {n}.', { n: 5 })).toBe('At least 5.');
  });
  it('Я20: статусы и ошибки мероприятий, статусы матчей, матчи ребенка и публичная страница сбора без русского текста вне tr(); причины освобождения из базы не переводятся', () => {
    const files = ['../lib/clubEvents.ts', '../lib/matchRsvp.ts', '../screens/ChildMatches.tsx', '../camp/publicCamp.ts', '../camp/guestForm.ts', '../screens/CampApplicationsMine.tsx', '../lib/campApplications.ts'];
    for (const f of files) {
      const src = SOURCES[f];
      expect(src, f).toBeTruthy();
      const rest = src
        .replace(/\btr\('(?:[^'\\]|\\.)*'/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        // причины освобождения записываются в базу и сравниваются с ней; буква группы — проверка по данным
        .replace(/export const (UN)?EXEMPT_REASON = '[^']*';/g, '')
        .replace(/\/-\[A-Za-zА-Яа-я\]\$\//g, '');
      expect(rest.match(/[А-Яа-я][^\n]*/g) ?? [], f).toEqual([]);
    }
    expect(SOURCES['../lib/clubEvents.ts']).toContain("export const EXEMPT_REASON = 'Освобождение от оплаты';");
    // DAYS в «Расписании» уже собран через tr(): второй вызов не нужен
    expect(SOURCES['../screens/Schedule.tsx']).toContain('<strong>{DAYS[s.weekday]}</strong>');
    setLangForTests('en');
    expect(tr('Лимит: {x} · Свободно: {x2}', { x: 20, x2: 3 })).toBe('Limit: 20 · Free: 3');
    expect(tr('Сбор не найден')).toBe('Camp not found');
  });
  it('Я21: плашка предпросмотра, сообщения «Должников» и ошибка повторного платежа переводятся; успех в «Должниках» не определяется по русскому тексту', () => {
    const app = SOURCES['../App.tsx'];
    expect(app).not.toMatch(/<span>Режим просмотра/);
    expect(app).toContain("tr('Режим просмотра: {x}', { x: tr(PREVIEW_LABEL[preview]) })");
    expect(app).toContain("{tr('Выйти')}</button>");
    const debtors = SOURCES['../screens/Debtors.tsx'];
    expect(debtors).not.toMatch(/\/\^\(Создано\|Скопировано/);
    expect(debtors).toContain('{tr(msg.text)}');
    expect(SOURCES['../lib/paymentAdd.ts']).toContain("tr('Платеж с такими данными уже записан с другими параметрами. Проверьте список платежей игрока.')");
    setLangForTests('en');
    expect(tr('Режим просмотра: {x}', { x: tr('Гость') })).toBe('Preview mode: Guest');
    expect(tr('Этот платеж уже был записан ранее, второй не создан.')).not.toBe('Этот платеж уже был записан ранее, второй не создан.');
    expect(tr('Платеж с такими данными уже записан с другими параметрами. Проверьте список платежей игрока.')).not.toMatch(/[А-Яа-я]/);
  });
  it('Я22: правила оплаты, текст про экипировку и значения из базы показываются на выбранном языке, а в базе остаются русскими', async () => {
    const { PAYMENT_RULES } = await import('../lib/clubInfo');
    const { EQUIPMENT_REQUIRED_TEXT } = await import('../lib/equipment');
    // утвержденные тексты в коде не меняются: перевод только при показе
    expect(SOURCES['../lib/clubInfo.ts']).toContain("title: '1. Абонементы'");
    expect(SOURCES['../screens/PaymentInfo.tsx']).toContain('<h3>{tr(r.title)}</h3>');
    expect(SOURCES['../screens/PaymentInfo.tsx']).toContain('<RuleText text={tr(t)} />');
    expect(SOURCES['../screens/PlayerCardTabs.tsx']).toContain("requirement.split('\\n').map(line => tr(line)).join('\\n')");
    for (const f of ['../screens/Equipment.tsx', '../screens/useEquipmentPayments.tsx', '../screens/CashReport.tsx', '../screens/Camps.tsx', '../screens/Extra.tsx', '../screens/AdminPayments.tsx']) {
      expect(SOURCES[f], f).not.toMatch(/\$\{[a-z]\.method\}|<b>\{m\.method\}<\/b>/);
    }
    expect(SOURCES['../screens/TrainerLog.tsx']).toContain('{tr(it.kind)}');
    setLangForTests('en');
    for (const r of PAYMENT_RULES) {
      expect(tr(r.title), r.title).not.toMatch(/[\u0400-\u04FF]/);
      for (const t of r.items) expect(tr(t), t).not.toMatch(/[\u0400-\u04FF]/);
    }
    for (const line of EQUIPMENT_REQUIRED_TEXT.split('\n')) expect(tr(line), line).not.toMatch(/[\u0400-\u04FF]/);
    for (const v of ['Наличные', 'Перевод', 'Групповая', 'Групповая тренировка', 'Индивидуальная тренировка', 'Вратарская тренировка', 'Дополнительная тренировка', 'Матч']) expect(tr(v), v).not.toMatch(/[\u0400-\u04FF]/);
  });
  it('Я23: вход, ошибки ролей, пересечение записи, статус игрока, документы сбора, фильтры, очередь на выбранном языке; колонки CSV неизменны', async () => {
    const files = ['../screens/WaitlistList.tsx', '../screens/BrowserLogin.tsx', '../ui/FilterSheet.tsx', '../ui/MoreMenu.tsx', '../screens/bookingClash.ts', '../lib/campDocs.ts', '../lib/playerStatus.ts', '../lib/auth.ts', '../lib/equipmentExport.ts'];
    for (const f of files) {
      const src = SOURCES[f];
      expect(src, f).toBeTruthy();
      // Формат выгрузки — внешний контракт, а не переведенная строка интерфейса.
      const displaySource = f === '../lib/equipmentExport.ts'
        ? src.replace(/^const CSV_COLUMNS = \[[^\n]*\]\.join\(';'\);$/gm, '')
        : src;
      const rest = displaySource
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/console\.\w+\([^\n]*/g, '') // журнал для разработчика, не текст экрана
        .replace(/\btr\('(?:[^'\\]|\\.)*'/g, '');
      expect(rest.match(/[\u0400-\u04FF][^\n]*/g) ?? [], f).toEqual([]);
    }
    // тексты ошибок роли сравниваются в коде по-русски, переводятся при показе
    expect(SOURCES['../screens/RoleSelect.tsx']).toContain('setError(tr(res.text))');
    expect(SOURCES['../App.tsx']).toContain('setGuestError(tr(res.text))');
    const { ROLE_ERR_GENERIC, ROLE_ERR_NETWORK, ROLE_ERR_PROFILE, ROLE_ERR_SESSION } = await import('../lib/role');
    const { checkPdfFile } = await import('../lib/campDocs');
    const { statusLabel } = await import('../lib/playerStatus');
    const { equipmentCsv } = await import('../lib/equipmentExport');
    setLangForTests('en');
    for (const t of [ROLE_ERR_GENERIC, ROLE_ERR_NETWORK, ROLE_ERR_PROFILE, ROLE_ERR_SESSION]) expect(tr(t), t).not.toMatch(/[\u0400-\u04FF]/);
    expect(checkPdfFile({ name: 'a.txt', type: 'text/plain', size: 5 })).toBe('A PDF file is required.');
    for (const s of ['active', 'paused', 'inactive']) expect(statusLabel(s), s).not.toMatch(/[\u0400-\u04FF]/);
    const csv = equipmentCsv([{ id: '1', ordered_on: '2026-12-01', number: null, location: null, players: { full_name: 'A B' }, equipment_order_lines: [{ kit: 'x', size: null, quantity: 1 }] }], '');
    expect(csv.split('\r\n')[0]).toBe('\ufeffдата заказа;номер;игрок;группа;локация;вещь;размер;количество;id заказа');
  });
  it('Я11: у тренера переключатель языка стоит в «Мой профиль»', async () => {
    const { default: ProfileSrc } = await import('../screens/CoachProfile?raw');
    expect(ProfileSrc).toMatch(/<LangSwitch \/>/);
  });

  it('Я12: у администратора переключатель языка стоит в «Еще»', async () => {
    const { default: MoreSrc } = await import('../screens/More?raw');
    expect(MoreSrc).toMatch(/<LangSwitch \/>/);
  });

  it('Я13: нижнее меню родителя, гостя и кассы, выход без сохранения и статус заказа идут через tr()', async () => {
    const app = SOURCES['../App.tsx'];
    expect(app).not.toMatch(/label: '[^']*[А-Яа-я]/);
    expect(SOURCES['../nav/DirtyGuardHost.tsx']).toMatch(/title: tr\('Уйти без сохранения\?'\)/);
    const { orderStatusLabel } = await import('../lib/equipment');
    setLangForTests('en');
    expect(orderStatusLabel('ready')).toBe('Ready for pickup');
    expect(orderStatusLabel('cancelled')).toBe('Cancelled');
    expect(tr('Расписание')).toBe(EN['Расписание']);
    setLangForTests('ru');
    expect(orderStatusLabel('ready')).toBe('Готов к выдаче');
  });
  it('Я14: в меню тренера и админа на английском нет двух одинаковых пунктов («Отметки» и «Посещаемость»)', async () => {
    const { COACH_BAR } = await import('../lib/coachMenu');
    setLangForTests('en');
    const labels = COACH_BAR.map(x => tr(x.label));
    expect(new Set(labels).size).toBe(labels.length);
    expect(tr('Отметки')).not.toBe(tr('Посещаемость'));
  });
});

describe('#1495: даты и формы слов на языке приложения', () => {
  it('у каждого trn() есть грузинское слово', () => {
    const miss: string[] = [];
    for (const [file, src] of Object.entries(SOURCES)) {
      for (const m of src.matchAll(/\btrn\(/g)) {
        let depth = 0;
        let i = m.index + 3;
        do { if ('(['.includes(src[i])) depth++; else if (')]'.includes(src[i])) depth--; i++; } while (depth > 0 && i < src.length);
        const call = src.slice(m.index, i);
        if (!/[\u10d0-\u10ff]/.test(call)) miss.push(`${file}: ${call}`);
      }
    }
    expect(miss).toEqual([]);
  });
  it('месяц и год: русский, английский, грузинский без чужих заглавных; текст родителям всегда русский', () => {
    for (const [l, name, inText] of [['ru', 'Декабрь 2026 г.', 'декабрь 2026 г.'], ['en', 'December 2026', 'December 2026']] as const) {
      setLangForTests(l);
      expect(monthYear('2026-12-01')).toBe(name);
      expect(monthYearInText('2026-12')).toBe(inText);
      expect(monthForParents('2026-12-01')).toBe('декабрь');
    }
    setLangForTests('ka');
    expect(monthYear('2026-12-01')).toMatch(/^დეკემბერი,? 2026$/);
    expect(monthYearInText('2026-12-01')).toMatch(/^დეკემბერი,? 2026$/);
    expect(monthForParents('2026-12-01')).toBe('декабрь');
    expect(updatedLabel('2026-11-02')).not.toMatch(/[а-я]/i);
  });
  it('lang у страницы совпадает с выбранным языком', () => {
    for (const l of ['ka', 'en', 'ru'] as const) {
      setLangForTests(l);
      applyDocumentLang();
      expect(document.documentElement.lang).toBe(l);
    }
  });
});
