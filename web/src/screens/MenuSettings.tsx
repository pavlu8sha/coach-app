import { useEffect, useState } from 'react';
import { DEFAULT_BAR, MAX_BAR, MENU_KEY, SECTIONS, parseBar, sectionById, type SectionId } from '../lib/adminMenu';
import { supabase } from '../lib/supabase';
import { ListRow } from '../ui/components';
import { Failure, Loading } from './Message';
import { errMsg } from '../lib/coach';
import { tr } from '../i18n';

// Администратор выбирает, какие разделы стоят на нижней панели и в каком порядке; остальные лежат в «Еще»
export default function MenuSettings({ onChanged }: { onChanged: () => void }) {
  const [clubId, setClubId] = useState<string | null>(null);
  const [bar, setBar] = useState<SectionId[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    void (async () => {
      const c = await supabase.from('clubs').select('id').limit(1);
      if (c.error) return setError(errMsg(c.error));
      const cid = ((c.data ?? []) as { id: string }[])[0]?.id ?? null;
      setClubId(cid);
      if (!cid) return setError(tr('Клуб не найден'));
      const st = await supabase.from('club_settings').select('value').eq('club_id', cid).eq('key', MENU_KEY).maybeSingle();
      if (st.error) return setError(errMsg(st.error));
      setBar(parseBar((st.data as { value: string } | null)?.value));
    })();
  }, [reload]);

  if (error) return <Failure title={tr('Не удалось загрузить меню')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (!bar) return <Loading title={tr('Меню')} />;

  const change = (next: SectionId[]) => { setBar(next); setMsg(null); };
  const move = (i: number, d: -1 | 1) => {
    const next = [...bar];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    change(next);
  };
  const rest = SECTIONS.filter(s => !bar.includes(s.id));

  const save = async (value: SectionId[]) => {
    if (!clubId) return;
    setBusy(true);
    const r = await supabase.from('club_settings').upsert({ club_id: clubId, key: MENU_KEY, scope: '', value: JSON.stringify({ bar: value }) }, { onConflict: 'club_id,key,scope' });
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: tr('Не удалось сохранить меню.') });
    setBar(value);
    setMsg({ ok: true, text: tr('Меню сохранено.') });
    onChanged();
  };

  return (
    <main className="page ks-menu">
      <h1>{tr('Меню')}</h1>
      <p className="muted">{tr('На нижней панели до {MAX_BAR} разделов, пятой всегда идет «Еще». Все остальное лежит в «Еще».', { MAX_BAR })}</p>
      <p className="ks-label">{tr('На панели')}</p>
      {bar.map((id, i) => (
        <ListRow
          key={id}
          icon={sectionById(id)?.icon}
          title={sectionById(id)?.title ?? id}
          end={
            <span className="ks-line">
              <button type="button" className="ks-btn secondary sm" style={{ width: 'auto' }} aria-label={tr('Выше: {title}', { title: sectionById(id)?.title })} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button type="button" className="ks-btn secondary sm" style={{ width: 'auto' }} aria-label={tr('Ниже: {title}', { title: sectionById(id)?.title })} disabled={i === bar.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button type="button" className="ks-btn secondary sm" style={{ width: 'auto' }} aria-label={tr('В «Еще»: {title}', { title: sectionById(id)?.title })} disabled={bar.length <= 1} onClick={() => change(bar.filter(x => x !== id))}>{tr('В «Еще»')}</button>
            </span>
          }
        />
      ))}
      <p className="ks-label">{tr('В «Еще»')}</p>
      {rest.filter(s => s.id !== 'menu').map(s => (
        <ListRow
          key={s.id}
          icon={s.icon}
          title={s.title}
          sub={[s.sub]}
          end={<button type="button" className="ks-btn secondary sm" style={{ width: 'auto' }} aria-label={tr('На панель: {title}', { title: s.title })} disabled={bar.length >= MAX_BAR} onClick={() => change([...bar, s.id])}>{tr('На панель')}</button>}
        />
      ))}
      {msg && <p className={msg.ok ? 'ks-ok' : 'error'}>{msg.text}</p>}
      <button type="button" className="ks-btn" disabled={busy} onClick={() => void save(bar)}>{tr('Сохранить меню')}</button>
      <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void save(DEFAULT_BAR)}>{tr('Вернуть как было')}</button>
    </main>
  );
}
