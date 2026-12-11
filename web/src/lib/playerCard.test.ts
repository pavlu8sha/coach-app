// Модель личной карточки игрока (К1.2–К1.4, К1.9; docs/PLAYER_CARD_IMAGE_ACCEPTANCE.md).
import { describe, expect, it } from 'vitest';
import { seasonStart } from './seasonStats';
import { cardFileName, cardModel, defaultCardOpts, loadCardOpts, saveCardOpts, type CardInput } from './playerCard';

const today = '2026-12-11';
const base: CardInput = {
  fullName: 'Петрова Аня', firstName: 'Аня', lastName: 'Петрова', birthDate: '2016-04-02', groupName: 'U10-A',
  position: 'Нападающий', jerseyNumber: 10, jerseyTeam: 'U10', jerseySeasonStart: seasonStart(today),
};

describe('модель карточки', () => {
  it('К1.2/К1.4: имя, фамилия, номер, позиция, группа, только год рождения', () => {
    expect(cardModel(base, defaultCardOpts, today)).toEqual({ first: 'Аня', last: 'Петрова', number: 10, position: 'Нападающий', group: 'U10-A', year: '2016', theme: 'navy' });
  });

  it('К1.3: пустые данные дают null, а не нули и пустые строки', () => {
    const m = cardModel({ ...base, jerseyNumber: null, position: '  ', birthDate: null, groupName: null }, defaultCardOpts, today);
    expect(m.number).toBeNull();
    expect(m.position).toBeNull();
    expect(m.year).toBeNull();
    expect(m.group).toBeNull();
  });

  it('К1.3: номер чужой команды или чужого сезона не показывается', () => {
    expect(cardModel({ ...base, jerseyTeam: 'U11' }, defaultCardOpts, today).number).toBeNull();
    expect(cardModel({ ...base, jerseySeasonStart: '2020-09-01' }, defaultCardOpts, today).number).toBeNull();
  });

  it('К1.3: номер 0 не превращается в пустое значение, но и не выдумывается', () => {
    expect(cardModel({ ...base, jerseyNumber: 7 }, defaultCardOpts, today).number).toBe(7);
  });

  it('без отдельных имени и фамилии берётся полное имя одной строкой, без разбора', () => {
    const m = cardModel({ ...base, firstName: null, lastName: null, fullName: 'Анна-Мария Петрова' }, defaultCardOpts, today);
    expect(m.first).toBe('Анна-Мария Петрова');
    expect(m.last).toBeNull();
  });

  it('К1.5: выключенные поля убираются, тема меняется, имя отключить нельзя', () => {
    const m = cardModel(base, { number: false, position: false, group: false, year: false, photo: false, theme: 'green' }, today);
    expect(m).toEqual({ first: 'Аня', last: 'Петрова', number: null, position: null, group: null, year: null, theme: 'green' });
  });
});

describe('выбор вида карточки на устройстве', () => {
  it('К1.5/К1.9: сохраняется по игроку, чужой игрок получает значения по умолчанию', () => {
    saveCardOpts('p1', { number: false, position: true, group: true, year: false, photo: false, theme: 'red' });
    expect(loadCardOpts('p1')).toEqual({ number: false, position: true, group: true, year: false, photo: false, theme: 'red' });
    expect(loadCardOpts('p2')).toEqual(defaultCardOpts);
  });

  it('Ф2.5: выбор, сохранённый в К1 (без поля фото), читается, фото по умолчанию включено', () => {
    localStorage.setItem('ks.card.opts.p1', JSON.stringify({ number: false, position: true, group: true, year: true, theme: 'green' }));
    expect(loadCardOpts('p1')).toEqual({ number: false, position: true, group: true, year: true, photo: true, theme: 'green' });
  });

  it('К1.9: повреждённое значение игнорируется', () => {
    localStorage.setItem('ks.card.opts.p1', '{не json');
    expect(loadCardOpts('p1')).toEqual(defaultCardOpts);
    localStorage.setItem('ks.card.opts.p1', JSON.stringify({ number: 'да', theme: 'pink' }));
    expect(loadCardOpts('p1')).toEqual(defaultCardOpts);
  });

  it('ошибка записи хранилища не ломает экран', () => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new Error('quota'); };
    try { expect(() => saveCardOpts('p1', defaultCardOpts)).not.toThrow(); } finally { Storage.prototype.setItem = orig; }
  });
});

describe('имя файла', () => {
  it('К1.6: karta-<имя>.png без небезопасных символов', () => {
    expect(cardFileName('Аня', 'Петрова')).toBe('karta-Аня-Петрова.png');
    expect(cardFileName('A/b\\c:*?', null)).toBe('karta-A-b-c.png');
    expect(cardFileName('', null)).toBe('karta.png');
  });
});
