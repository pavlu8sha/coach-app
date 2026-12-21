import { useState } from 'react';
import { lang } from '../i18n';

type Slot = { name: string; day: string; time: string; total: number };
type Outline = { title: string; blocks: { name: string; min: number; rules: string }[] };

export function readOutline(text: string, slot: Slot): Outline {
  const p = JSON.parse(text);
  if (p?.format !== 'touchline.plan/1' || p.team !== slot.name || p.date !== slot.day ||
      p.time !== slot.time || p.players !== slot.total || typeof p.title !== 'string' ||
      !p.title.trim() || !Array.isArray(p.blocks) || !p.blocks.length || p.blocks.length > 100 ||
      !p.blocks.every((b: Outline['blocks'][number]) => typeof b?.name === 'string' &&
        typeof b.rules === 'string' && Number.isInteger(b.min) && b.min > 0 && b.min <= 180)) throw Error();
  return p;
}

export default function Touchline({ slot }: { slot: Slot }) {
  const en = lang() === 'en';
  const [plan, set] = useState<Outline | null>();
  const [busy, loading] = useState(false);
  function send() {
    const data = { format: 'coach.session/1', team: slot.name, date: slot.day, time: slot.time, players: slot.total };
    const a = document.createElement('a');
    a.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(data));
    a.download = 'coach-' + slot.day + '.json';
    a.click();
  }
  return <details className="ks-card" style={{overflowWrap:'anywhere'}}>
    <summary>Touchline</summary>
    <p>{en ? 'Group, date, start time and squad size only.' : 'Только группа, дата, время и численность.'}</p>
    <button type="button" onClick={send}>{en ? 'Download session' : 'Скачать занятие'}</button>
    <p>{en ? 'View returned plan here until you leave this screen.' : 'Открыть готовый план до выхода с экрана.'}</p>
    <input aria-label="Touchline JSON" style={{maxWidth:'100%'}} type="file" accept=".json" disabled={busy} onChange={async e => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (!f) return;
      loading(true);
      set(undefined);
      try {
        if (f.size > 512000) throw Error();
        set(readOutline(await f.text(), slot));
      } catch { set(null); } finally { loading(false); }
    }}/>
    {busy && <p role="status">…</p>}
    {plan === null && <p role="alert">{en ? 'Invalid or mismatched plan. Choose another file.' : 'Проверьте файл и параметры занятия. Выберите файл ещё раз.'}</p>}
    {plan && <><h3>{plan.title}</h3><ol>{plan.blocks.map((b,i) =>
      <li key={i}><strong>{b.name} · {b.min} {en ? 'min' : 'мин'}</strong><p>{b.rules}</p></li>)}</ol></>}
  </details>;
}
