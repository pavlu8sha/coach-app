import { describe, expect, it } from 'vitest';
import { DEFAULT_BAR, SECTIONS, adminBarItems, parseBar, type SectionId } from './adminMenu';

describe('нижняя панель администратора', () => {
  it('без настройки или с испорченной — панель по умолчанию', () => {
    expect(parseBar(null)).toEqual(DEFAULT_BAR);
    expect(parseBar('не json')).toEqual(DEFAULT_BAR);
    expect(parseBar('{"bar":[]}')).toEqual(DEFAULT_BAR);
  });

  it('берёт сохранённый порядок, отбрасывает неизвестные, повторы и «Меню», не больше четырёх', () => {
    expect(parseBar('{"bar":["money","sessions","money","x","menu","players","cmatches","stats"]}')).toEqual(['money', 'sessions', 'players', 'cmatches']);
  });

  it('пункта «Пересчёт баллов за матчи» нет (#504): сохранённый в панели старый пункт отбрасывается', () => {
    expect(SECTIONS.some(s => (s.id as string) === 'recalc' || s.title.includes('Пересчёт баллов'))).toBe(false);
    expect(parseBar('{"bar":["recalc","money"]}')).toEqual(['money']);
  });

  // #718, N1: утверждённая таблица подписей панели (https://github.com/pavlu8sha/coach-app/issues/718#issuecomment-7372817488)
  const SHORT: Record<string, string> = {
    clubevents: 'События', ind: 'Индивид.', extra: 'Доп. занятия', content: 'Статьи', tlog: 'Учёт трен.', points: 'Баллы',
    payinfo: 'Реквизиты', club: 'Настройки', pstart: 'Старт баллов', pcheck: 'Сверка',
  };
  it('короткие подписи: ровно утверждённые 10, у остальных 14 разделов подписи нет', () => {
    expect(SECTIONS).toHaveLength(24);
    for (const s of SECTIONS) expect(s.shortLabel, s.id).toBe(SHORT[s.id]);
    expect(SECTIONS.filter(s => s.shortLabel)).toHaveLength(10);
  });

  it('панель показывает короткую подпись, а при её отсутствии полное название; «Ещё» последним', () => {
    const items = adminBarItems(['clubevents', 'sessions', 'pcheck', 'ind']);
    expect(items.map(i => i.label)).toEqual(['События', 'Отметки', 'Сверка', 'Индивид.', 'Ещё']);
    expect(items.map(i => i.value)).toEqual(['clubevents', 'sessions', 'pcheck', 'ind', 'more']);
  });

  it('полные названия не изменены (каталог «Ещё», настройки меню и заголовки берут title)', () => {
    const titles = Object.fromEntries(SECTIONS.map(s => [s.id, s.title]));
    expect(titles).toMatchObject({ clubevents: 'Мероприятия', ind: 'Индивидуальные', extra: 'Дополнительные', content: 'Статьи клуба', tlog: 'Учёт тренеров', points: 'Баллы игроков', payinfo: 'Реквизиты и правила оплаты', club: 'Настройки клуба', pstart: 'Старт подсчёта баллов', pcheck: 'Сверка баллов' });
    expect(DEFAULT_BAR.map(id => SECTIONS.find(s => s.id === id)?.shortLabel)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('любая комбинация из 4 разделов даёт подписи не длиннее 12 символов', () => {
    const all = SECTIONS.map(s => s.id) as SectionId[];
    for (const it of adminBarItems(all)) expect(it.label.length, it.label).toBeLessThanOrEqual(12);
  });
});
