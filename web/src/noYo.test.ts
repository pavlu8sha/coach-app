import { describe, expect, it } from 'vitest';
import { PAYMENT_RULES } from './lib/clubInfo';

// #1044: в интерфейсе нет буквы «ё» (решение владельца 10.12.2026). Исключения — тексты, которые должны дословно
// совпадать с базой или внешними данными, и строки, где «ё» — часть логики (текст согласия, lib/consent.ts, с версии lawyer-2026-11-v2 тоже без «ё», 0281):
// - lib/clubInfo.ts, блок реквизитов и правил оплаты: дословно совпадает с миграцией 0099 (paymentInfo.test.ts);
// - lib/firstWaveImport.ts: нормализация имен из таблицы «ё» → «е»; screens/PlayerEdit.tsx: «ё» в шаблоне поиска дублей;
// - lib/firstWaveImport.test.ts: проверка этой нормализации;
// - i18n/en.ts и i18n/ka.ts: ключи перевода правил оплаты (ключ должен дословно совпадать с текстом из базы, перевод без «ё»).
const SOURCES = import.meta.glob(['./**/*.ts', './**/*.tsx', './**/*.css', '!./noYo.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const ALLOWED_FILES = new Set(['./lib/firstWaveImport.test.ts']);
// блок реквизитов и правил оплаты в clubInfo: от PAYMENT_DETAILS до конца PAYMENT_RULES
const paymentBlock = (text: string) => {
  const lines = text.split('\n');
  const from = lines.findIndex(l => l.startsWith('export const PAYMENT_DETAILS'));
  const rules = lines.findIndex(l => l.startsWith('export const PAYMENT_RULES'));
  const to = rules + lines.slice(rules).findIndex(l => l === '];');
  return (i: number) => from >= 0 && rules >= 0 && i >= from && i <= to;
};
const PAYMENT_KEYS = new Set(PAYMENT_RULES.flatMap(r => [r.title, ...r.items]));
// строка словаря вида «  'ключ': 'перевод',»: «ё» допустима только в ключе правила оплаты, но не в переводе
const paymentKeyLine = (line: string) => {
  const m = /^  '((?:[^'\\]|\\.)*)': '((?:[^'\\]|\\.)*)',$/.exec(line);
  return !!m && PAYMENT_KEYS.has(m[1]) && !/[ёЁ]/.test(m[2]);
};
const allowedLine = (file: string, line: string, i: number, inPayment: (i: number) => boolean) =>
  (file === './lib/firstWaveImport.ts' && line.includes('replace(/ё/g')) ||
  (file === './screens/PlayerEdit.tsx' && line.includes('replace(/ё/gi')) ||
  (file === './lib/clubInfo.ts' && inPayment(i)) ||
  ((file === './i18n/en.ts' || file === './i18n/ka.ts') && paymentKeyLine(line));

describe('#1044: без «ё» в текстах интерфейса', () => {
  it('ни в одном исходнике приложения нет «ё», кроме перечисленных исключений', () => {
    const found: string[] = [];
    for (const [file, text] of Object.entries(SOURCES)) {
      if (ALLOWED_FILES.has(file)) continue;
      const inPayment = paymentBlock(text);
      text.split('\n').forEach((line, i) => { if (/[ёЁ]/.test(line) && !allowedLine(file, line, i, inPayment)) found.push(`${file}:${i + 1}`); });
    }
    expect(found).toEqual([]);
  });
});
