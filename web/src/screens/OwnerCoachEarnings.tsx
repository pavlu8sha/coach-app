import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { supabase } from '../lib/supabase';
import { ListRow, SwitchRow } from '../ui/components';

type Coach = { id: string; revision: number; name: string; staff: string | null; account: string | null; on: boolean };

/** Кому из тренеров владелец показывает заработок (0457). По умолчанию никому. */
export default function OwnerCoachEarnings() {
  const [rows, setRows] = useState<Coach[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void (async () => {
      const r = await Promise.resolve(supabase.rpc('owner_coach_earnings_list')).catch(() => null);
      if (!active) return;
      if (r?.error?.code === 'PGRST202') return setRows([]); // миграции еще нет: раздела нет
      const ok = r && !r.error && Array.isArray(r.data);
      setFailed(!ok);
      if (ok) setRows(r.data as Coach[]);
    })();
    return () => { active = false; };
  }, [attempt]);

  const toggle = async (c: Coach, on: boolean) => {
    if (busy) return;
    setBusy(c.id);
    setError(null);
    const r = await Promise.resolve(supabase.rpc('owner_coach_earnings_set', { p_trainer: c.id, p_revision: c.revision, p_on: on })).catch(() => null);
    setBusy(null);
    if (r && !r.error) return setRows(old => old?.map(x => (x.id === c.id ? { ...x, on } : x)) ?? null);
    const changed = r?.error?.message.includes('trainer changed');
    setError(changed ? tr('Карточка тренера изменилась. Список обновлен, проверьте и повторите.') : tr('Не удалось сохранить настройку.'));
    if (changed) setAttempt(n => n + 1);
  };

  if (rows?.length === 0 || (!rows && !failed)) return null;
  return (
    <section aria-label={tr('Кто видит свой заработок')}>
      <h2 className="ks-list-head"><span>{tr('Кто видит свой заработок')}</span></h2>
      <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>{tr('Тренер увидит в «Мой профиль» только свои начисления и выплаты по месяцам. Основания ручных начислений, комментарии и остаток не показываются.')}</p>
      {failed && <p role="alert" className="ks-muted">{tr('Не удалось загрузить список тренеров.')}{' '}<button type="button" className="ks-back" onClick={() => setAttempt(n => n + 1)}>{tr('Повторить')}</button></p>}
      {error && <p role="alert" className="error">{error}</p>}
      {rows?.map(c => c.staff && c.account !== null
        ? <SwitchRow key={c.id} id={'earn-' + c.id} label={c.account && c.account !== c.name ? `${c.name} (${c.account})` : c.name} checked={c.on} disabled={busy !== null} onChange={v => void toggle(c, v)} />
        : <ListRow key={c.id} title={c.name} sub={[c.account === null ? tr('Нет аккаунта в карточке тренера') : tr('Нет имени в учете')]} />)}
    </section>
  );
}
