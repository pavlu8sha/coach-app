// Group the full verifier output, including stale entries. Never infer success from missing lines.
import { readFileSync } from 'node:fs';

const sections = [
  ['Матчи и турниры', /^(match|is_match|set_match|tournament)/],
  ['Сборы', /^camp/],
  ['Экипировка', /^(eq_|equipment)/],
  ['Мероприятия', /^(event_|club_event)/],
  ['Занятия', /^(attendance|booking|coach_groups|extra_|first_wave|ind_|individual_|mark_attendance|open_session|own_visit|session|tl_|trainer_|training_log|waitlist|weekly_schedule)/],
  ['Оплаты и абонементы', /^(cash_|create_subscription|debtors|fee_|payment|prices|service_payment|subscription)/],
  ['Баллы', /^(point|set_points|group_rating|rules|records|skills|player_skills)/],
  ['Игроки и семьи', /^(child_|data_requests|decide_link|erase_parent|group_parents|group_roster|link_requests|parent|player|public_player|reject_data|search_players|trials)/],
  ['Клуб и общие функции', /.*/],
];
const rules = ['grants','direct','cross-club','legacy','concurrency','rls','constraint','search-path','public-execute','stale'];
const output = readFileSync(process.argv[2], 'utf8');
const expected = output.match(/^DB contracts: .*current, (\d+) violations$/m)?.[1];
const counts = new Map();
for (const line of output.split(/\r?\n/)) {
  const stale = /^(Stale contract|Invalid or stale exception): /.test(line);
  const [id, rule] = line.split(' / ');
  if (!stale && !id.startsWith('public.')) continue;
  const section = stale ? 'Устаревшие записи' : sections.find(([, re]) => re.test(id.slice(7)))[0];
  const key = stale ? 'stale' : rule;
  if (!rules.includes(key)) throw Error('Unknown rule ' + key);
  if (!counts.has(section)) counts.set(section, Object.fromEntries(rules.map(r => [r, 0])));
  counts.get(section)[key]++;
}
const sum = row => Object.values(row).reduce((a,b) => a+b,0);
const totals = Object.fromEntries(rules.map(r => [r, [...counts.values()].reduce((n,row) => n+row[r],0)]));
if (sum(totals) !== Number(expected)) throw Error('Missing or incomplete verifier output');
console.log(['Раздел', ...rules, 'Всего'].join(' | '));
console.log(Array(rules.length+2).fill('---').join(' | '));
for (const [name,row] of [...counts, ['Всего', totals]]) console.log([name, ...Object.values(row), sum(row)].join(' | '));
