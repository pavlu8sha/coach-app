import { useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { supabase } from '../lib/supabase';
import { useConfirm } from '../ui/ConfirmSheet';
import { norm, trainerError, usage, type Names, type Registry, type Trainer } from './TrainerRegistry';

// Карточка тренера на экране доступа (НК5): без нее человека нет в расписании и «Учете».
// Права и группы доступа этот блок не меняет; функции те же, что в «Реестре».
interface State { linked: Trainer | null; free: Trainer[]; unbound: Names['unbound'] }

export default function CoachCardLink({ userId, name, groups }: { userId: string; name: string; groups: string[] }) {
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [title, setTitle] = useState(name);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const { ask, dialog } = useConfirm();
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  useEffect(() => {
    let on = true;
    void (async () => {
      try {
        const [r, n] = await Promise.all([supabase.rpc('trainer_list', { p_include_inactive: false }), supabase.rpc('trainer_names')]);
        if (r.error) throw r.error;
        if (n.error) throw n.error;
        const list = (r.data as Registry | null)?.trainers;
        if (!Array.isArray(list)) throw new Error('registry unavailable');
        if (!on) return;
        setState({ linked: list.find(t => t.user_id === userId) ?? null, free: list.filter(t => !t.user_id && t.status === 'active'), unbound: (n.data as Names | null)?.unbound ?? [] });
        setFailed(null);
      } catch (e) { if (on) setFailed(trainerError(e)); }
    })();
    return () => { on = false; };
  }, [userId, version]);

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    let bad: string | null;
    try { bad = await action(); } catch (e) { bad = trainerError(e); }
    if (!live.current) return;
    setBusy(false);
    setError(bad);
  };
  const create = async (): Promise<string | null> => {
    const id = crypto.randomUUID();
    const used = state!.unbound.find(u => norm(u.name) === norm(title));
    if (used && !(await ask({ title: tr('Это тот же человек?'), lines: [[tr('Имя в учете'), used.name], [tr('Записи'), usage(used)]],
      note: tr('Карточка будет связана с этими записями, сами записи не изменятся. Если это другой человек, отмените и укажите имя, которое его отличит.'), confirmLabel: tr('Да, связать') }))) return null;
    const saved = await supabase.rpc('trainer_save', { p_trainer_id: id, p_revision: 0, p_display_name: title.trim(), p_groups: groups });
    if (saved.error) return trainerError(saved.error);
    const link = await supabase.rpc('trainer_link_user', { p_trainer_id: id, p_revision: 1, p_user_id: userId });
    if (link.error) {
      if (live.current) { setPick(id); setVersion(v => v + 1); } // карточка уже есть: повтор связывает ее, а не создает вторую
      return tr('Карточка создана, но аккаунт не связан. Выберите ее в списке и нажмите «Связать карточку».');
    }
    const bound = used ? await supabase.rpc('trainer_set_log_name', { p_trainer_id: id, p_revision: 2, p_name: used.name }) : null;
    if (live.current) setVersion(v => v + 1);
    return bound?.error ? tr('Карточка сохранена, но имя «{x}» не связано. Откройте карточку и повторите.', { x: used!.name }) : null;
  };
  const link = async (): Promise<string | null> => {
    const t = state!.free.find(x => x.id === pick);
    if (!t) return null;
    const r = await supabase.rpc('trainer_link_user', { p_trainer_id: t.id, p_revision: t.revision, p_user_id: userId });
    if (live.current) setVersion(v => v + 1);
    return r.error ? trainerError(r.error) : null;
  };

  return (
    <section className="ks-card" aria-busy={!state && !failed} style={{ minHeight: 120 }}>
      {dialog}
      <h2 className="ks-section-title" style={{ marginTop: 0 }}>{tr('Карточка тренера')}</h2>
      {failed ? (
        <p className="error" role="alert">{failed} <button type="button" className="link-btn" onClick={() => setVersion(v => v + 1)}>{tr('Повторить')}</button></p>
      ) : !state ? null : state.linked ? (
        <>
          <p style={{ margin: 0, overflowWrap: 'anywhere' }}><b>{state.linked.display_name}</b></p>
          <p className="muted" style={{ marginBottom: 0 }}>{tr('Связана с этим аккаунтом. Изменить ее можно в «Реестре».')}</p>
        </>
      ) : (
        <>
          <p className="muted" style={{ marginTop: 0 }}>{tr('Без карточки тренера нельзя поставить в расписание, и его «Учет» будет пустым.')}</p>
          {state.free.length > 0 && (
            <>
              <label className="field">{tr('Карточка без аккаунта')}
                <select value={pick} disabled={busy} onChange={e => setPick(e.target.value)}>
                  <option value="">{tr('Выберите карточку')}</option>
                  {state.free.map(t => <option key={t.id} value={t.id}>{t.display_name}</option>)}
                </select>
              </label>
              <button type="button" className="ks-btn secondary" style={{ marginBottom: 14 }} disabled={busy || !state.free.some(t => t.id === pick)} onClick={() => void run(link)}>{tr('Связать карточку')}</button>
            </>
          )}
          <label className="field">{tr('Имя тренера')}
            <input value={title} maxLength={100} disabled={busy} onChange={e => setTitle(e.target.value)} />
          </label>
          <button type="button" className="ks-btn" disabled={busy || !title.trim()} onClick={() => void run(create)}>{tr('Создать карточку')}</button>
        </>
      )}
      {error && <p className="error" role="alert" style={{ marginBottom: 0 }}>{error}</p>}
    </section>
  );
}
