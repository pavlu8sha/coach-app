import { describe, expect, it } from 'vitest';
import { readPlan, sessionFile, squadFits } from './touchline';

// Условия приемки: docs/COACH_TOUCHLINE_ACCEPTANCE.md
const slot = { name: 'U9', day: '2026-12-10', time: '09:00', total: 10 };
const plan = { format: 'touchline.plan/1', team: 'U9', date: slot.day, time: slot.time, players: 10, title: 'Пас', blocks: [{ name: 'Квадрат', rules: 'Два касания', min: 10 }] };
const read = (change: object = {}) => readPlan(JSON.stringify({ ...plan, ...change }), slot);

it('Т3: в файле занятия только группа, дата, время и число игроков', async () => {
  const file = sessionFile({ ...slot, name: ' U9 ' });
  expect(file.name).toBe('coach-2026-12-10.json');
  const text = await new Promise<string>(done => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(file); });
  expect(JSON.parse(text)).toEqual({ format: 'coach.session/1', team: 'U9', date: '2026-12-10', time: '09:00', players: 10 });
});

it('Т2: Touchline принимает состав от 1 до 100', () => {
  expect([null, 0, 1, 100, 101].map(squadFits)).toEqual([false, false, true, true, false]);
});

describe('Т6: разбор вернувшегося плана', () => {
  it('план того же занятия принимается, лишние поля не проходят дальше', () => {
    expect(read({ secret: 'x', blocks: [{ ...plan.blocks[0], html: '<b>' }] })).toEqual({ plan: { title: 'Пас', blocks: plan.blocks } });
  });
  it('план другого занятия отличается от поврежденного файла', () => {
    for (const change of [{ team: 'U10' }, { players: 9 }, { time: '10:00' }, { date: '2026-12-11' }, { date: undefined }]) expect(read(change)).toEqual({ problem: 'mismatch' });
  });
  it('чужой, пустой и слишком большой по числу блоков файл отклоняется', () => {
    const block = plan.blocks[0];
    for (const change of [{ format: 'coach.session/1' }, { title: ' ' }, { blocks: [] }, { blocks: 'x' }, { blocks: [null] }, { blocks: [{ ...block, min: 0 }] },
      { blocks: [{ ...block, min: 1.5 }] }, { blocks: [{ ...block, rules: 1 }] }, { blocks: Array(101).fill(block) }]) expect(read(change)).toEqual({ problem: 'invalid' });
    for (const text of ['', 'null', '[]', '1', '{']) expect(readPlan(text, slot)).toEqual({ problem: 'invalid' });
  });
});
