import { describe, expect, it } from 'vitest';

// #1044: в интерфейсе нет буквы «ё» (решение владельца 10.12.2026). Исключения — тексты, которые должны дословно
// совпадать с базой или внешними данными, и строки, где «ё» — часть логики:
// - lib/consent.ts: текст согласия юриста; правка текста требует новой версии в consent_versions (миграция);
// - lib/clubInfo.ts, блок реквизитов и правил оплаты: дословно совпадает с миграцией 0099 (paymentInfo.test.ts);
// - lib/firstWaveImport.ts: нормализация имен из таблицы «ё» → «е»; screens/PlayerEdit.tsx: «ё» в шаблоне поиска дублей;
// - lib/firstWaveImport.test.ts: проверка этой нормализации.
const SOURCES = import.meta.glob(['./**/*.ts', './**/*.tsx', './**/*.css', '!./noYo.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const ALLOWED_FILES = new Set(['./lib/consent.ts', './lib/firstWaveImport.test.ts']);
// блок реквизитов и правил оплаты в clubInfo: от PAYMENT_DETAILS до конца PAYMENT_RULES
const paymentBlock = (text: string) => {
  const lines = text.split('\n');
  const from = lines.findIndex(l => l.startsWith('export const PAYMENT_DETAILS'));
  const rules = lines.findIndex(l => l.startsWith('export const PAYMENT_RULES'));
  const to = rules + lines.slice(rules).findIndex(l => l === '];');
  return (i: number) => from >= 0 && rules >= 0 && i >= from && i <= to;
};
const allowedLine = (file: string, line: string, i: number, inPayment: (i: number) => boolean) =>
  (file === './lib/firstWaveImport.ts' && line.includes('replace(/ё/g')) ||
  (file === './screens/PlayerEdit.tsx' && line.includes('replace(/ё/gi')) ||
  (file === './lib/clubInfo.ts' && inPayment(i));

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
