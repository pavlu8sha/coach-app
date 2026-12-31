import { intlZone } from '../lib/clubTime';
import { useEffect, useState } from 'react';
import { genericKnown, userError } from '../lib/userError';
import { supabase } from '../lib/supabase';
import { lang, tr } from '../i18n';

interface Entry { at: string; action: string; by_family: boolean; actor_name: string | null; starts_at: string | null; group_name: string | null; reason: string | null }

const ACTIONS: Record<string, string> = {
  contact: tr('Связались с семьей'),
  invite: tr('Приглашение на пробную'),
  confirm: tr('Семья подтвердила время'),
  reschedule: tr('Семья попросила другое время'),
  cancel: tr('Клуб отменил пробную'),
  present: tr('Был на пробной'),
  absent: tr('Не пришел на пробную'),
  accept: tr('Клуб пригласил вступить'),
  apply: tr('Семья отправила анкету'),
  correct: tr('Анкета возвращена на исправление'),
  enroll: tr('Зачислен в группу'),
  reject: tr('Отказ клуба'),
  withdraw: tr('Отозвала семья'),
  reopen: tr('Заявка открыта снова'),
};
const when = (iso: string) => new Date(iso).toLocaleString(lang(), { timeZone: intlZone(), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** История заявки (#793, 0481): загружается при раскрытии, руками не меняется. */
export default function LeadHistory({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open || rows) return;
    let active = true;
    setError('');
    async function load() {
      const r = await supabase.rpc('trial_history', { p_trial: id });
      if (r.error?.code === 'PGRST202') { if (active) setError(tr('История появится после обновления базы (миграция 0481).')); return; }
      if (r.error) throw r.error;
      if (!Array.isArray(r.data)) throw new Error('trial_history');
      if (active) setRows(r.data as Entry[]);
    }
    void load().catch(e => {
      if (active) setError(userError(e, genericKnown));
    });
    return () => { active = false; };
  }, [open, rows, id, attempt]);
  return <details onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="ks-disclosure">{tr('История')}</summary>
    {error ? <p role="alert">{error} <button type="button" className="link-btn" onClick={() => setAttempt(n => n + 1)}>{tr('Повторить')}</button></p>
      : !rows ? <p className="ks-muted">{tr('Загрузка…')}</p>
      : !rows.length ? <p className="ks-muted">{tr('Записей пока нет. История ведется с момента обновления.')}</p>
      : <ol className="lead-history">{rows.map((e, i) => <li key={e.at + i}>
        <b>{ACTIONS[e.action] ?? e.action}</b>
        {(e.group_name || e.starts_at) && <div>{[e.group_name, e.starts_at && when(e.starts_at)].filter(Boolean).join(' · ')}</div>}
        {e.reason && <div>{tr('Причина: {reason}', { reason: e.reason })}</div>}
        <div className="ks-muted">{[when(e.at), e.by_family ? tr('семья') : e.actor_name].filter(Boolean).join(' · ')}</div>
      </li>)}</ol>}
  </details>;
}
