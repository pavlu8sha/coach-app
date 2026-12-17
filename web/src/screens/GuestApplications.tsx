import { useEffect, useState } from 'react';
import { lang } from '../i18n';
import { supabase } from '../lib/supabase';
import { guestLaunch } from '../lib/startParam';
import { Docs } from './ParentCamps';

interface Application {
  id: string; camp_id: string; title: string; child: string;
  state: 'new' | 'approved' | 'rejected' | 'cancelled'; note: string | null;
}

function GuestDocs({ cid }: { cid: string }) {
  const [docs, setDocs] = useState<{ id: string; title: string; version: number }[]>();
  const [failed, setFailed] = useState(false);
  const en = lang() === 'en';
  useEffect(() => {
    let live = true;
    void supabase.rpc('camp_documents_list', { cid }).then(r => {
      if (!live) return;
      if (r.error || !Array.isArray(r.data)) setFailed(true);
      else setDocs(r.data);
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [cid]);
  if (failed) return <p role="alert">{en ? 'Documents unavailable. Refresh applications.' : 'Документы недоступны. Обновите заявки.'}</p>;
  if (!docs) return <p role="status">…</p>;
  return docs.length ? <Docs docs={docs} /> : null;
}

function Inbox() {
  const en = lang() === 'en';
  const [adding, setAdding] = useState(guestLaunch);
  const [code, setCode] = useState('');
  const [rows, setRows] = useState<Application[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const labels = en
    ? { new: 'Under review', approved: 'Approved', rejected: 'Declined', cancelled: 'Cancelled' }
    : { new: 'На рассмотрении', approved: 'Одобрено', rejected: 'Отклонено', cancelled: 'Запись отменена' };
  async function load(receipt?: string) {
    setBusy(true);
    setError('');
    setRows(undefined);
    try {
      if (receipt) {
        const result = await supabase.rpc('camp_guest_confirm', { code: receipt });
        if (result.error || !result.data) {
          setError(result.error?.code === '23505'
            ? (en ? 'Already applied. Contact the club.' : 'Заявка уже есть. Свяжитесь с клубом.')
            : (en ? 'Check the code, connection and availability.' : 'Проверьте код, связь и наличие мест.'));
          return;
        }
        setCode('');
        setAdding(false);
      }
      const result = await supabase.rpc('camp_guest_mine');
      if (result.error || !Array.isArray(result.data)) throw new Error();
      setRows(result.data);
    } catch {
      setError(en ? 'Connection failed. Try again.' : 'Ошибка связи. Повторите попытку.');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { void load(); }, []);
  return <>
    {adding || !rows?.length ? <>
    <p className="muted">{en ? 'Paste your code within 30 minutes. Only confirm your own application.' : 'Вставьте код в течение 30 минут. Подтверждайте только свою заявку.'}</p>
    <label className="field">{en ? 'Private code from camp page' : 'Личный код со страницы сбора'}
      <input placeholder={en ? 'Paste code' : 'Вставьте код'} autoComplete="off" disabled={busy} value={code} maxLength={38} onChange={e => setCode(e.target.value)} />
    </label>
    <button className="ks-btn" type="button" disabled={busy || !code.trim()} onClick={() => void load(code.trim())}>
      {en ? 'Send for review' : 'Передать на рассмотрение'}
    </button>
    </> : <button type="button" className="ks-btn secondary" onClick={() => setAdding(true)}>
      {en ? '+ Enter another code' : '+ Ввести ещё один код'}
    </button>}
    {busy && <p role="status">{en ? 'Loading…' : 'Загрузка…'}</p>}
    {error && <p role="alert">{error}</p>}
    {rows?.length === 0 && <p>{en ? 'No applications yet' : 'Заявок пока нет'}</p>}
    {rows?.map(row => <article key={row.id} style={{ marginBlock: 16, overflowWrap: 'anywhere' }}>
      <h3>{row.title} · {row.child}</h3>
      <strong style={{ display: 'inline-block', padding: '5px 12px', borderRadius: 18, fontSize: 14,
        background: row.state === 'approved' ? '#d9f5e9' : '#fff0d3', color: row.state === 'approved' ? '#136147' : '#73460a' }}>
        {labels[row.state]}
      </strong>
      {row.state === 'new' && <p className="muted">{en ? 'The club will review your application. Your place is not reserved yet.' : 'Администратор проверит заявку. Место пока не забронировано.'}</p>}
      {row.note && <p>{row.note}</p>}
      {row.state === 'approved' && <GuestDocs cid={row.camp_id} />}
    </article>)}
    <button className="ks-btn secondary" type="button" disabled={busy} onClick={() => void load()}>
      {en ? 'Refresh applications' : 'Обновить заявки'}
    </button>
  </>;
}

export function GuestApplications() {
  const [open, setOpen] = useState(guestLaunch);
  return <details open={open} className="ks-card" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary style={{ cursor: 'pointer', fontWeight: 700, paddingBlock: 6 }}>{lang() === 'en' ? 'Guest applications' : 'Гостевые заявки'}</summary>
    {open && <Inbox />}
  </details>;
}
