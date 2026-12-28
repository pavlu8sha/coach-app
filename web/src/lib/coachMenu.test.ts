import { describe, expect, it } from 'vitest';
import { COACH_BAR } from './coachMenu';

describe('нижняя панель тренера', () => {
  it('Е1: пять пунктов, последний «Еще», «Учет» внутри него', () => {
    expect(COACH_BAR.map(x => x.label)).toEqual(['Отметки', 'Матчи', 'Посещаемость', 'Группа', 'Еще']);
    expect(new Set(COACH_BAR.map(x => x.value)).size).toBe(COACH_BAR.length);
  });
});
