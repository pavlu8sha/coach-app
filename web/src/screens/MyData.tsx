import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { Pill } from '../ui/components';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';
import { useConfirm } from '../ui/ConfirmSheet';
import { coachError, errMsg } from '../lib/coach';
import { tr } from '../i18n';

interface Req { id: string; status: 'open' | 'done' | 'rejected'; created_at: string; note: string | null }

const unavailableErr = (m: string) => (m.includes('Could not find the function') || m.includes('schema cache') ? tr('Это действие пока недоступно.') : coachError(m));
const fmt = (iso: string) => iso.slice(0, 10).split('-').reverse().join('.');

// «Мои данные»: выгрузка своих данных одним файлом и запрос на удаление данных (обрабатывает администратор клуба).
export default function MyData({ onBack }: { onBack: () => void }) {
  const { ask, dialog: confirmDialog } = useConfirm();
  const [req, setReq] = useState<Req | null | undefined>(undefined); // undefined — загрузка, null — запросов нет
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dump, setDump] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const r = await supabase.from('data_requests').select('id, status, created_at, note').eq('kind', 'delete').order('created_at', { ascending: false }).limit(1);
      if (r.error) return setReq(null); // таблицы еще нет (миграция не применена): блок удаления покажет «недоступно» при попытке
      setReq(((r.data ?? []) as Req[])[0] ?? null);
    })();
  }, [reload]);

  const exportData = async () => {
    setBusy(true);
    setMsg(null);
    const r = await supabase.rpc('export_my_data');
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: unavailableErr(r.error.message) });
    const text = JSON.stringify(r.data, null, 2);
    setDump(text);
    // скачивание файла; в некоторых версиях Telegram оно закрыто, поэтому ниже есть «Скопировать»
    try {
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'kickstart-moi-dannye.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      /* остается «Скопировать» */
    }
    setMsg({ ok: true, text: tr('Данные выгружены. Если файл не скачался, нажмите «Скопировать данные».') });
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(dump ?? '');
      setMsg({ ok: true, text: tr('Скопировано.') });
    } catch {
      setMsg({ ok: false, text: tr('Не удалось скопировать: выделите текст ниже и скопируйте вручную.') });
    }
  };
  const askRequestDelete = async () => {
    if (!(await ask({ title: tr('Отправить запрос на удаление данных?'), note: tr('Вы потеряете доступ к детям в приложении. Администратор удалит ваши данные.'), confirmLabel: tr('Отправить запрос'), danger: true }))) return;
    await requestDelete();
  };
  const requestDelete = async () => {
    setBusy(true);
    setMsg(null);
    const r = await supabase.rpc('request_data_deletion');
    setBusy(false);
   
    if (r.error) return setMsg({ ok: false, text: r.error.message.includes('already open') ? tr('Запрос уже отправлен и ждет обработки.') : unavailableErr(r.error.message) });
    setReload(n => n + 1);
  };

  if (error) return <Failure title={tr('Не удалось загрузить')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} back={<BackNav onBack={onBack} managed />} />;
  if (req === undefined) return <Loading />;

  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{tr('Мои данные')}</h1>

      <h3>{tr('Скачать')}</h3>
      <div className="ks-card">
        <p className="ks-muted" style={{ marginBottom: 10 }}>{tr('Ваши данные, данные ваших детей, которые вы видите в приложении, и отметки о согласии — одним файлом.')}</p>
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void exportData()}>{tr('Скачать мои данные')}</button>
        {dump && (
          <>
            <div style={{ height: 8 }} />
            <button type="button" className="ks-btn secondary" onClick={() => void copy()}>{tr('Скопировать данные')}</button>
            <div style={{ marginTop: 8 }}><ExpandableTextarea label={tr('Выгруженные данные')} readOnly rows={6} value={dump} /></div>
          </>
        )}
      </div>
      {msg && <p className={msg.ok ? 'ks-ok' : 'error'}>{msg.text}</p>}

      <h3>{tr('Удаление данных')}</h3>
      <div className="ks-card">
        {req?.status === 'open' ? (
          <>
            <Pill tone="warning" dot>{tr('Запрос отправлен {x}', { x: fmt(req.created_at) })}</Pill>
            <p className="ks-muted" style={{ marginTop: 8 }}>{tr('Администратор клуба обработает его.')}</p>
          </>
        ) : (
          <>
            {req?.status === 'done' && <p className="ks-ok">{tr('Ваш прошлый запрос выполнен {x}.', { x: fmt(req.created_at) })}</p>}
            {req?.status === 'rejected' && <p className="error">{tr('Прошлый запрос отклонен')}{req.note ? `: ${req.note}` : ''}{tr('. Вопросы — администратору клуба.')}</p>}
            <p className="ks-muted" style={{ margin: '8px 0 10px' }}>
              {tr('Администратор клуба удалит ваши данные в приложении: связи с детьми, запросы, отметки о согласии и имя. Данные самих игроков принадлежат клубу и этим запросом не удаляются.')}
            </p>
            <button type="button" className="ks-btn secondary" onClick={() => void askRequestDelete()}>{tr('Удалить мои данные')}</button>
          </>
        )}
      </div>
      {confirmDialog}
    </main>
  );
}
