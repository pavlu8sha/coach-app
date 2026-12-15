import { afterEach, describe, expect, it } from 'vitest';
import { setLangForTests } from '../i18n';
import { signupDayTitle, signupText, type SignupSession } from './indSignupText';

// Условия приемки: docs/IND_SIGNUP_TEXT_ACCEPTANCE.md (С1–С9)
const caps = { individual: 6, goalkeepers: 7 };
const sat: SignupSession = { id: 'a', starts_at: '2026-12-12T19:00:00', ends_at: '2026-12-12T20:00:00', topic: 'Прием мяча и удары по воротам', goalkeepers: false, names: ['Tikhonov Pavel', 'Chebotarev Andrey', 'Filatov Gleb', 'Dzidziguri Matvey'], queue: [] };
const sunInd: SignupSession = { id: 'b', starts_at: '2026-12-13T18:00:00', ends_at: '2026-12-13T19:00:00', topic: 'Прием мяча и удары по воротам', goalkeepers: false, names: ['Rudenko Egor', 'Lenkov Maxim', 'Krivolapov Timofey', 'Filatov Gleb', 'Chebotarev Andrey', 'Bagulin Misha'], queue: ['Siachko Ilia', 'Beresnev Fedor'] };
const sunGk: SignupSession = { id: 'c', starts_at: '2026-12-13T19:00:00', ends_at: '2026-12-13T20:00:00', topic: null, goalkeepers: true, names: ['Gilichinskiy Shunya'], queue: [] };

afterEach(() => setLangForTests(null));

describe('текст списка записавшихся', () => {
  it('С1–С6: дни по порядку, тема, время, участники по алфавиту, свободные места, очередь в ее порядке, вратари', () => {
    expect(signupText([sunGk, sat, sunInd], caps, 'list', '2026-12-08')).toBe([
      'Списки записавшихся на индивидуальные и вратарские тренировки.',
      '',
      '📅 12.12.2026 (суббота)',
      '',
      '⚽ Индивидуальная тренировка по теме «Прием мяча и удары по воротам»',
      '',
      '⏰ 19:00–20:00',
      '1 — Chebotarev Andrey',
      '2 — Dzidziguri Matvey',
      '3 — Filatov Gleb',
      '4 — Tikhonov Pavel',
      'Есть 2 свободных места!',
      '',
      '📅 13.12.2026 (воскресенье)',
      '',
      '⚽ Индивидуальная тренировка по теме «Прием мяча и удары по воротам»',
      '',
      '⏰ 18:00–19:00',
      '1 — Bagulin Misha',
      '2 — Chebotarev Andrey',
      '3 — Filatov Gleb',
      '4 — Krivolapov Timofey',
      '5 — Lenkov Maxim',
      '6 — Rudenko Egor',
      'В очереди, если освободятся места:',
      '1 — Siachko Ilia',
      '2 — Beresnev Fedor',
      '',
      '🧤 Вратари',
      '',
      '⏰ 19:00–20:00',
      '1 — Gilichinskiy Shunya',
      'Есть 6 свободных мест!',
    ].join('\n'));
  });

  it('С7: напоминание: приветствие и только занятия сегодняшнего дня', () => {
    const t = signupText([sat, sunInd, sunGk], caps, 'reminder', '2026-12-12');
    expect(t.startsWith('Добрый день!\n\nЖдем сегодня всех записавшихся к указанному времени.\n\n📅 12.12.2026 (суббота)\n\n')).toBe(true);
    expect(t).toContain('4 — Tikhonov Pavel\nЕсть 2 свободных места!');
    expect(t).not.toContain('13.12.2026');
    expect(signupText([sat], caps, 'reminder', '2026-12-14')).toBe('');
  });

  it('С3: свободные места по числу: 1 место, без места строки нет, лимит не задан — строки нет', () => {
    const one = signupText([{ ...sat, names: sat.names.concat('X Y') }], { ...caps, individual: 6 }, 'list', '');
    expect(one).toContain('Есть 1 свободное место!');
    expect(signupText([sunInd], caps, 'list', '')).not.toMatch(/свободн/);
    expect(signupText([{ ...sat, names: [...sat.names, 'A', 'B', 'C'] }], caps, 'list', '')).not.toMatch(/свободн/); // записано больше лимита
    expect(signupText([sat], { individual: NaN, goalkeepers: NaN }, 'list', '')).not.toMatch(/свободн/);
  });

  it('С4: без темы и без окончания; вратарское с темой', () => {
    const t = signupText([{ ...sat, topic: '  ', ends_at: null, names: [] }, { ...sunGk, topic: 'Выход на мяч' }], caps, 'list', '');
    expect(t).toContain('⚽ Индивидуальная тренировка\n\n⏰ 19:00\nЕсть 6 свободных мест!');
    expect(t).toContain('🧤 Вратарская тренировка по теме «Выход на мяч»');
  });

  it('С8: занятий нет — пустая строка', () => {
    expect(signupText([], caps, 'list', '2026-12-12')).toBe('');
  });

  it('С9: по-английски весь текст на английском', () => {
    setLangForTests('en');
    const t = signupText([sat, sunInd, sunGk], caps, 'list', '');
    expect(signupDayTitle('2026-12-12')).toBe('12.12.2026 (Saturday)');
    expect(t).toContain('Sign-up lists for individual and goalkeeper trainings.');
    expect(t).toContain('2 free spots left!');
    expect(t).toContain('Waiting list, if spots open up:');
    expect(t).toContain('🧤 Goalkeepers');
    expect(t).toContain('6 free spots left!');
    // кириллица только в данных (тема и имена), служебного русского текста нет
    expect(t.replace(/Прием мяча и удары по воротам/g, '')).not.toMatch(/[Ѐ-ӿ]/);
    expect(signupText([sat], caps, 'reminder', '2026-12-12').startsWith('Hello!\n\n')).toBe(true);
  });

  it('М10: свое число мест занятия важнее клубного; без него — клубное', () => {
    const own: SignupSession = { ...sunGk, id: 'd', capacity: 4 };
    expect(signupText([own], caps, 'list', '2026-12-08')).toContain('1 — Gilichinskiy Shunya\nЕсть 3 свободных места!');
    const ind3: SignupSession = { ...sat, id: 'e', capacity: 3 };
    expect(signupText([ind3], caps, 'list', '2026-12-08')).not.toContain('свободн'); // 4 записано при 3 местах: строки нет
    expect(signupText([{ ...sunGk, capacity: null }], caps, 'list', '2026-12-08')).toContain('Есть 6 свободных мест!');
  });
});
