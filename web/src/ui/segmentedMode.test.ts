import { describe, expect, it } from 'vitest';

// #1399: у Segmented без mode остались legacy-вкладки (role="tab" без панели). Новый переключатель обязан назвать режим:
// фильтр или параметр формы — mode="filter", настоящие разделы с панелью — SectionTabs.
const SOURCES = import.meta.glob(['../**/*.tsx', '!../**/*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
// Открывающий тег целиком: стрелки внутри свойств (=>) не считаются концом тега
const calls = (text: string) => [...text.matchAll(/<Segmented\b(?:<[^>]*>)?(?=\s)(?:=>|[^>])*>/g)].map(m => m[0]);

describe('#1399: режим переключателя задан явно', () => {
  it('в приложении нет вызовов Segmented без mode="filter"', () => {
    const all = Object.entries(SOURCES).flatMap(([file, text]) => calls(text).map(tag => ({ file, tag })));
    expect(all.length).toBeGreaterThan(30); // поиск действительно находит вызовы
    expect(all.filter(c => !/\smode="filter"/.test(c.tag)).map(c => c.file)).toEqual([]);
  });
});
