import { locale, tr } from '../i18n';
import { KICKSTART_BRAND, type CardBrand, drawBrand, FONT, fitFont, loadImage, roundPath, spaced, stripes } from './playerCard';
import { clubPaint } from '../ui/clubTheme';
import { quarterLabel } from './quarter';

// Итоги за 3 месяца (0397): данные экрана и картинка для семьи. Условия: docs/CHILD_QUARTER_ACCEPTANCE.md.
// Голов, оценок, пропусков и сравнений здесь нет (ИТ-03).

export interface QuarterSummary { first_name: string; group_name: string | null; trainings: number; matches: number; note: string | null; note_group: string | null }

export const NOTE_MAX = 300; // тот же предел в quarter_note_set

export const hasQuarterData = (s: QuarterSummary | null | undefined): s is QuarterSummary => Boolean(s && (s.trainings > 0 || s.matches > 0 || s.note));

const form = (n: number) => new Intl.PluralRules(locale()).select(n);
const trainingsWord = (n: number) => { const f = form(n); return f === 'one' ? tr('тренировка') : f === 'few' ? tr('тренировки') : tr('тренировок'); };
const matchesWord = (n: number) => { const f = form(n); return f === 'one' ? tr('матч') : f === 'few' ? tr('матча') : tr('матчей'); };

/** Числа периода; нулевые не показываем (ИТ-03). */
export const quarterFacts = (s: QuarterSummary): { value: number; label: string }[] => [
  ...(s.trainings > 0 ? [{ value: s.trainings, label: trainingsWord(s.trainings) }] : []),
  ...(s.matches > 0 ? [{ value: s.matches, label: matchesWord(s.matches) }] : []),
];

export const noteAuthor = (s: QuarterSummary) => (s.note_group ? tr('Тренер {x}', { x: s.note_group }) : tr('Тренер'));

/** Описание картинки для скринридера: все, что на ней написано. */
export const quarterAlt = (s: QuarterSummary, quarter: string) =>
  [`${s.first_name}, ${quarterLabel(quarter)}`, ...quarterFacts(s).map(f => `${f.value} ${f.label}`), ...(s.note ? [`${noteAuthor(s)}: ${s.note}`] : [])].join('. ');

/** Строки текста не шире max; слово длиннее строки делится по буквам. */
export function wrapText(text: string, max: number, width: (t: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (width(line ? `${line} ${word}` : word) <= max) { line = line ? `${line} ${word}` : word; continue; }
    if (line) lines.push(line);
    line = '';
    for (const ch of word) {
      if (line && width(line + ch) > max) { lines.push(line); line = ''; }
      line += ch;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const W = 1080;
const PAD = 84;

/** PNG с итогами периода. Высота зависит от длины слова тренера. Бросает ошибку, если браузер не смог создать файл. */
export async function renderQuarterPng(s: QuarterSummary, quarter: string, color: string | null = null, brand: CardBrand = KICKSTART_BRAND): Promise<Blob> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  const paint = clubPaint(color); // цвет клуба (docs/CLUB_THEME_ACCEPTANCE.md, Ц23)
  const mark = brand.own ? await loadImage('/card-mark-white.png') : null; // знак Kickstart другим клубам не ставим, как на карточке игрока
  const noteFont = `500 46px ${FONT}`;
  ctx.font = noteFont;
  const lines = s.note ? wrapText(`«${s.note}»`, W - PAD * 2 - 80, t => ctx.measureText(t).width) : [];
  const facts = quarterFacts(s);
  const factsY = 470;
  const noteY = factsY + (facts.length ? 320 : 0);
  const noteH = lines.length ? 60 + lines.length * 64 + 90 : 0;
  const H = Math.max(1080, noteY + noteH + 190);
  canvas.width = W;
  canvas.height = H; // размер сбрасывает настройки контекста, поэтому шрифты ниже ставятся заново

  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, paint('#12306a'));
  bg.addColorStop(0.55, paint('#0a1d46'));
  bg.addColorStop(1, paint('#050f2a'));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  stripes(ctx, 1, paint, H);

  ctx.fillStyle = '#ffffff';
  const mw = 110;
  if (mark) ctx.drawImage(mark, PAD, 76, mw, (mark.height / mark.width) * mw);
  ctx.textAlign = 'left';
  ctx.font = `italic 800 60px ${FONT}`;
  drawBrand(ctx, brand, mark ? PAD + mw + 24 : PAD);

  fitFont(ctx, s.first_name, 112, 48, W - PAD * 2);
  ctx.fillText(s.first_name, PAD, 330);
  ctx.fillStyle = paint('rgba(205,220,250,0.92)');
  const sub = [quarterLabel(quarter), s.group_name].filter(Boolean).join(' · ');
  fitFont(ctx, sub, 48, 28, W - PAD * 2, 500);
  ctx.fillText(sub, PAD, 404);

  const gap = 32;
  const box = (W - PAD * 2 - gap * (facts.length - 1)) / Math.max(1, facts.length);
  facts.forEach((f, i) => {
    const x = PAD + i * (box + gap);
    ctx.fillStyle = paint('rgba(120,170,255,0.14)');
    roundPath(ctx, x, factsY, box, 270, 40);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 140px ${FONT}`;
    ctx.fillText(String(f.value), x + box / 2, factsY + 155);
    ctx.fillStyle = paint('rgba(205,220,250,0.92)');
    ctx.font = `500 44px ${FONT}`;
    ctx.fillText(f.label, x + box / 2, factsY + 225);
  });

  if (lines.length) {
    ctx.fillStyle = paint('rgba(120,170,255,0.14)');
    roundPath(ctx, PAD, noteY, W - PAD * 2, noteH, 40);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = noteFont;
    lines.forEach((l, i) => ctx.fillText(l, PAD + 40, noteY + 86 + i * 64));
    ctx.fillStyle = paint('rgba(205,220,250,0.85)');
    fitFont(ctx, noteAuthor(s), 38, 24, W - PAD * 2 - 80, 500);
    ctx.fillText(noteAuthor(s), PAD + 40, noteY + noteH - 40);
  }

  ctx.fillStyle = paint('rgba(190,210,255,0.85)');
  ctx.font = `600 32px ${FONT}`;
  if (!brand.own) fitFont(ctx, brand.footer, 32, 14, W - 168 - 6 * brand.footer.length, 600);
  spaced(ctx, brand.footer, W / 2, H - 72, brand.own ? 14 : 6, 'center');
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('blob'))), 'image/png'));
}
