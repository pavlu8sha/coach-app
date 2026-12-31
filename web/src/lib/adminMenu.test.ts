import { describe, expect, it } from 'vitest';
import { DEFAULT_BAR, SECTIONS, adminBarItems, parseBar, type SectionId } from './adminMenu';

describe('нижняя панель администратора', () => {
  it('без настройки или с испорченной — панель по умолчанию', () => {
    expect(parseBar(null)).toEqual(DEFAULT_BAR);
    expect(parseBar('не json')).toEqual(DEFAULT_BAR);
    expect(parseBar('{"bar":[]}')).toEqual(DEFAULT_BAR);
  });

  it('берет сохраненный порядок, отбрасывает неизвестные, повторы и «Меню», не больше четырех', () => {
    expect(parseBar('{"bar":["money","sessions","money","x","menu","players","cmatches","stats"]}')).toEqual(['money', 'sessions', 'players', 'cmatches']);
  });

  it('пункта «Пересчет баллов за матчи» нет (#504): сохраненный в панели старый пункт отбрасывается', () => {
    expect(SECTIONS.some(s => (s.id as string) === 'recalc' || s.title.includes('Пересчет баллов'))).toBe(false);
    expect(parseBar('{"bar":["recalc","money"]}')).toEqual(['money']);
  });

  // #718, N1: утвержденная таблица подписей панели (https://github.com/pavlu8sha/coach-app/issues/718#issuecomment-7372817488)
  const SHORT: Record<string, string> = {
    clubevents: 'События', ind: 'Индивид.', extra: 'Доп. занятия', content: 'Статьи', tlog: 'Учет трен.', points: 'Баллы', missed: 'Не были',
    payinfo: 'Реквизиты', club: 'Настройки', pstart: 'Старт баллов', pcheck: 'Сверка', journal: 'Журнал',
    homework: 'Задания', // #265
  };
  it('короткие подписи: утвержденные 10, «Не были» (0391), «Задания» (#265) и «Журнал», у остальных 15 разделов подписи нет', () => {
    expect(SECTIONS).toHaveLength(28);
    for (const s of SECTIONS) expect(s.shortLabel, s.id).toBe(SHORT[s.id]);
    expect(SECTIONS.filter(s => s.shortLabel)).toHaveLength(13);
  });

  it('панель показывает короткую подпись, а при ее отсутствии полное название; «Еще» последним', () => {
    const items = adminBarItems(['clubevents', 'sessions', 'pcheck', 'ind']);
    expect(items.map(i => i.label)).toEqual(['События', 'Отметки', 'Сверка', 'Индивид.', 'Еще']);
    expect(items.map(i => i.value)).toEqual(['clubevents', 'sessions', 'pcheck', 'ind', 'more']);
  });

  it('полные названия не изменены (каталог «Еще», настройки меню и заголовки берут title)', () => {
    const titles = Object.fromEntries(SECTIONS.map(s => [s.id, s.title]));
    expect(titles).toMatchObject({ clubevents: 'Мероприятия', ind: 'Индивидуальные', extra: 'Дополнительные', content: 'Статьи клуба', tlog: 'Учет тренеров', points: 'Баллы игроков', payinfo: 'Реквизиты и правила оплаты', club: 'Настройки клуба', pstart: 'Старт подсчета баллов', pcheck: 'Сверка баллов' });
    expect(DEFAULT_BAR.map(id => SECTIONS.find(s => s.id === id)?.shortLabel)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('подпись на панели не длиннее 12 символов у каждого из 27 выбираемых разделов', () => {
    for (const s of SECTIONS.filter(x => x.id !== 'menu')) expect((s.shortLabel ?? s.title).length, s.id).toBeLessThanOrEqual(12);
  });

  // Допустимые конфигурации панели: 27 выбираемых разделов («Меню» parseBar отбрасывает), от 1 до 4 пунктов, порядок не важен для набора
  it('все 20 853 допустимых набора (1–4 из 27): панель = выбранные пункты + «Еще», подписи непустые и различаются, «Еще» последним', () => {
    const ids = SECTIONS.map(s => s.id).filter(id => id !== 'menu') as SectionId[];
    expect(ids).toHaveLength(27);
    let total = 0;
    const check = (set: SectionId[]) => {
      total++;
      expect(parseBar(JSON.stringify({ bar: set }))).toEqual(set); // набор действительно допустим для панели
      const items = adminBarItems(set);
      if (items.length !== set.length + 1 || items[items.length - 1].label !== 'Еще') throw new Error('форма панели: ' + set.join());
      const labels = items.map(i => i.label);
      if (new Set(labels).size !== labels.length || labels.some(l => !l || l.length > 12)) throw new Error('подписи: ' + labels.join('|'));
      items.slice(0, -1).forEach((it, k) => {
        const sec = SECTIONS.find(x => x.id === set[k])!;
        if (it.value !== sec.id || it.label !== (sec.shortLabel ?? sec.title) || it.ariaLabel !== (sec.shortLabel ? sec.title : undefined)) throw new Error('пункт: ' + set[k]);
      });
    };
    const rec = (start: number, set: SectionId[]) => {
      if (set.length) check(set);
      if (set.length === 4) return;
      for (let i = start; i < ids.length; i++) rec(i + 1, [...set, ids[i]]);
    };
    rec(0, []);
    expect(total).toBe(20853);
  });
});
