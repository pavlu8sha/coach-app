import { afterEach, describe, expect, it } from 'vitest';
import { setLangForTests } from '../i18n';
import { eventTitle, trainingTitle } from './trainingTitle';

// Условия приемки: docs/acceptance/calendar-titles-i18n-2026-12-25.md
// Все виды названий, которые собирают parent_calendar, child_calendar и player_training_history (0298, 0422)
const SERVER_TITLES = [
  'Тренировка', 'Тренировка по расписанию', 'Групповая тренировка', 'Индивидуальная тренировка', 'Вратарская тренировка',
  'Дополнительная тренировка', 'Внеплановая тренировка', 'Перенесенная тренировка', 'Перенесенная тренировка (вместо 24.12)',
  'Тренировка перенесена на 28.12', 'Тренировка отменена', 'Доп. посещение: U9-A', 'Индивидуальная тренировка: Dribbling',
  'Вратарская тренировка: Passing', 'Тренировка по расписанию, время изменено (обычно 17:00)', 'Тренировка по расписанию, место изменено',
  'Групповая тренировка, время изменено (обычно 17:00)', 'Групповая тренировка, место изменено', 'Тренировка, место изменено',
];

afterEach(() => setLangForTests(null));

describe('названия тренировок из базы', () => {
  it.each(['en', 'ka'] as const)('НТ2: ни в одном названии не остается русского текста (%s)', l => {
    setLangForTests(l);
    for (const t of SERVER_TITLES) expect(trainingTitle(t), t).not.toMatch(/[\p{Script=Cyrillic}{}]/u);
  });

  it('НТ2: точные тексты, время и дата сохраняются', () => {
    setLangForTests('en');
    expect(trainingTitle('Тренировка по расписанию')).toBe('Scheduled training');
    expect(trainingTitle('Тренировка по расписанию, время изменено (обычно 17:00)')).toBe('Scheduled training, time changed (usually 17:00)');
    expect(trainingTitle('Перенесенная тренировка (вместо 24.12)')).toBe('Rescheduled training (instead of 24.12)');
    expect(trainingTitle('Тренировка перенесена на 28.12')).toBe('Training moved to 28.12');
    setLangForTests('ka');
    expect(trainingTitle('Тренировка по расписанию')).toBe('ვარჯიში განრიგის მიხედვით');
  });

  it('НТ3: тема и группа остаются как введены, незнакомый текст не меняется', () => {
    setLangForTests('en');
    expect(trainingTitle('Индивидуальная тренировка: Удар, место изменено')).toBe('Individual training: Удар, место изменено');
    expect(trainingTitle('Доп. посещение: Группа 1')).toBe('Extra visit: Группа 1');
    expect(trainingTitle('Открытый урок')).toBe('Открытый урок');
  });

  it('НТ4: по-русски названия не меняются', () => {
    setLangForTests('ru');
    for (const t of SERVER_TITLES) expect(trainingTitle(t)).toBe(t);
  });

  it('НТ6: названия мероприятий и сборов не переводятся, «Матч» без соперника переводится', () => {
    setLangForTests('en');
    expect(eventTitle({ event_type: 'club_event', title: 'Тренировка' })).toBe('Тренировка');
    expect(eventTitle({ event_type: 'camp', title: 'Тренировка' })).toBe('Тренировка');
    expect(eventTitle({ event_type: 'match', title: 'Матч' })).toBe('Match');
    expect(eventTitle({ event_type: 'match', title: 'Динамо' })).toBe('Динамо');
    expect(eventTitle({ event_type: 'training', title: 'Групповая тренировка' })).toBe('Group session');
  });
});
