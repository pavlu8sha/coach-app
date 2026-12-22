// @ts-expect-error в проекте нет типов node; vitest читает файлы напрямую
import { readFileSync } from 'node:fs';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import MatchResultRow from './MatchResultRow';

const row = (p: Partial<Parameters<typeof MatchResultRow>[0]>) => render(<MatchResultRow title="Соперник" meta="01.12.2026" gf={2} ga={1} {...p} />).container.firstElementChild as HTMLElement;

describe('строка результата матча (О1, О4, О5)', () => {
  it('светофор: победа, ничья, поражение, без счета', () => {
    expect(row({ gf: 2, ga: 1 })).toHaveClass('w');
    expect(row({ gf: 1, ga: 1 })).toHaveClass('d');
    expect(row({ gf: 0, ga: 1 })).toHaveClass('l');
    const n = row({ gf: null, ga: null });
    expect(n).toHaveClass('n');
    expect(n).toHaveTextContent('Без счета');
  });
  it('метка результата словом, цвет дополнительный', () => {
    row({ gf: 1, ga: 1 });
    expect(screen.getByText('Ничья')).toHaveClass('warning');
  });
  it('оценка 1-5 точками, баллы не выше 6; без оценки ничего', () => {
    const el = row({ kids: [{ status: 'played', rating: 5, best: true }] });
    expect(within(el).getByRole('img', { name: 'Оценка A+' }).querySelectorAll('i.f')).toHaveLength(5);
    expect(el).toHaveTextContent('+6 б.');
    const el2 = row({ kids: [{ status: 'played', rating: null }] });
    expect(within(el2).queryByRole('img', { name: /Оценка/ })).toBeNull();
    expect(el2).not.toHaveTextContent('б.');
  });
  it('без счета баллы не показываются; у «Не играл» нет оценки и звезды', () => {
    expect(row({ gf: null, ga: null, kids: [{ status: 'played', rating: 3 }] })).not.toHaveTextContent('б.');
    const el = row({ kids: [{ status: 'not', rating: 3, best: true }] });
    expect(el).toHaveTextContent('Не играл');
    expect(el).not.toHaveTextContent('Лучший');
  });
});

describe('строка ребенка на узком экране (#1218)', () => {
  const css: string = readFileSync('src/ui/kit.css', 'utf8');
  const lines = css.split('\n');
  it('имя с участием и оценка с баллами — два соседних блока, без отступа у оценки', () => {
    const el = row({ kids: [
      { name: 'Александр-Константин', status: 'played', rating: 4, best: true, goals: 2 },
      { name: 'Мия', status: 'not' },
      { name: 'Лука', status: 'played', rating: 2 },
    ] });
    const kids = el.querySelectorAll('.ks-mres-kid');
    expect(kids).toHaveLength(3);
    const first = kids[0];
    expect(first.children).toHaveLength(2);
    expect(first.children[0]).toHaveClass('ks-mres-who');
    expect(first.children[0]).toHaveTextContent('Александр-Константин: Играл · голы: 2');
    expect(first.children[1]).toHaveClass('ks-mres-rate');
    expect(first.children[1]).toHaveTextContent('+5 б.');
    expect(kids[1].children).toHaveLength(1);
    expect(kids[1]).toHaveTextContent('Мия: Не играл');
    expect(kids[2].children[1]).toHaveClass('ks-mres-rate');
  });
  it('CSS: оценка неразрывна и без левого отступа, на телефоне у всех детей под именем', () => {
    const rate = lines.find(l => l.startsWith('.ks-mres-rate {')) ?? '';
    expect(rate).toContain('white-space: nowrap');
    expect(rate).not.toContain('margin-left');
    const kid = lines.find(l => l.startsWith('.ks-row-sub.ks-mres-kid {')) ?? '';
    expect(kid).toContain('display: grid');
    const narrow = lines.find(l => l.startsWith('@media (max-width: 430px) { .ks-row-sub.ks-mres-kid')) ?? '';
    expect(narrow).toContain('grid-template-columns: minmax(0, 1fr); }');
  });
});

describe('плитки сводки: числа на одном уровне', () => {
  it('плитка прижимает содержимое к верху, чтобы переносимая подпись не сдвигала число', () => {
    const css: string = readFileSync('src/ui/kit.css', 'utf8');
    const rule = css.split('\n').find(l => l.startsWith('.ks-mres-tiles .ks-tile {')) ?? '';
    expect(rule).toContain('flex-direction: column-reverse');
    expect(rule).toContain('justify-content: flex-end'); // в column-reverse это верх плитки
  });
});
