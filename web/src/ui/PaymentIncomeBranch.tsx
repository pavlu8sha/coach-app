import { useEffect, useState } from 'react';
import { canonicalLocation } from '../lib/branches';
import { supabase } from '../lib/supabase';
import { tr } from '../i18n';

/**
 * Куда попадет доход (#1308, 0489): филиал решает сервер по обязательству, выбрать его нельзя. Филиал приема денег показан отдельно.
 * Строка вспомогательная: без 0489 или при сбое чтения ее нет, записи оплаты она не мешает.
 */
export function PaymentIncomeBranch({ playerId, kind, target }: { playerId: string; kind: string; target: string }) {
  const key = `${playerId}|${kind}|${target}`;
  const [got, setGot] = useState<{ key: string; branch: string | null } | null>(null);
  useEffect(() => {
    if (kind === 'remote' || !target) return; // онлайн-подписка ни к какому филиалу не относится
    let live = true;
    void Promise.resolve(supabase.rpc('payment_income_branch', { pid: playerId, p_kind: kind, p_target: target })).then(
      r => {
        const d = r.data as { branch?: unknown } | null;
        if (!live || r.error || !d || !('branch' in d)) return;
        setGot({ key, branch: typeof d.branch === 'string' && d.branch.trim() ? canonicalLocation(d.branch) : null });
      }, () => undefined);
    return () => { live = false; setGot(null); }; // вернулись к прежней оплате: ждем новый ответ, старый не показываем
  }, [key, playerId, kind, target]);
  if (got?.key !== key) return null;
  return <p className="ks-muted" style={{ margin: '4px 0' }}>{tr('Доход филиала')}: {got.branch ?? tr('Не определен')}</p>;
}
