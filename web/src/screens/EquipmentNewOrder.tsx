import { useEffect, useRef, useState } from 'react';
import { playerTeam, today } from '../lib/coach';
import { seasonStart } from '../lib/seasonStats';
import { supabase } from '../lib/supabase';
import { ListRow, SearchInput, SwitchRow } from '../ui/components';
import { BackNav } from '../ui/nav';
import { useDirtyGuard } from '../nav';
import { Loading } from './Message';
import { settingNumberError, useClubSettings } from '../lib/clubSettings';
import { tr } from '../i18n';
import { gel, num, errText, useNumberNote, knownNumbers } from './equipmentOrder';
import { useOrderCatalog } from './useOrderCatalog';
import { ParentEquipmentCatalog } from './ParentEquipmentCatalog';
import { EquipmentSizeSuggestions } from './EquipmentSizeSuggestions';

// Ключ запроса для идемпотентных вызовов: UUID (сервер принимает только его).
const newReqKey = () => globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.floor(Math.random() * 16); return (c === 'x' ? r : (r & 3) | 8).toString(16); });
interface JerseyRow { jersey_number: number | null; jersey_team: string | null; jersey_season_start: string | null }

export function NewOrder({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const { kits, sizes, catalogError: loadError, sizesError, sizesLoading, refresh } = useOrderCatalog();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; full_name: string; groups?: { location: string | null; name?: string | null } | null }[]>([]);
  const [player, setPlayer] = useState<{ id: string; full_name: string; groups?: { name?: string | null } | null } | null>(null);
  const [pick, setPick] = useState<Record<string, { size: string; quantity: number }>>({});
  const [insc, setInsc] = useState('');
  const [number, setNumber] = useState('');
  const [inst, setInst] = useState(false);
  const [loc, setLoc] = useState('');
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Ключ идемпотентности (#652, 0203): живет, пока заказ не создан. Повтор после обрыва связи вернет тот же заказ, а не второй.
  const orderKey = useRef(newReqKey());
  const settings = useClubSettings();
  useDirtyGuard(player !== null || Object.keys(pick).length > 0 || insc.trim() !== '' || number.trim() !== '' || custom.trim() !== '');
  const numberNote = useNumberNote(player?.id, number);

  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    const t = setTimeout(() => {
      void supabase.from('players').select('id, full_name, groups(location, name)').ilike('full_name', `%${q.trim()}%`).order('full_name').limit(8).then(r => {
        if (!r.error) setFound((r.data ?? []) as unknown as { id: string; full_name: string; groups?: { location: string | null } | null }[]);
      });
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  // Номер подставляем сами, его можно поправить: сначала действующий игровой номер профиля (команда и сезон текущие), иначе из прежних заказов игрока.
  const prefillNumber = async (id: string) => {
    const pr = await supabase.from('players').select('groups(name), player_profiles(jersey_number, jersey_team, jersey_season_start)').eq('id', id).maybeSingle();
    if (!pr.error && pr.data) {
      const row = pr.data as unknown as { groups: { name: string } | null; player_profiles: JerseyRow | JerseyRow[] | null };
      const j = Array.isArray(row.player_profiles) ? row.player_profiles[0] : row.player_profiles;
      if (j && j.jersey_number !== null && j.jersey_number !== undefined && j.jersey_team === playerTeam(row.groups?.name) && j.jersey_season_start === seasonStart(today())) {
        setNumber(cur => (cur.trim() ? cur : String(j.jersey_number)));
        return;
      }
    }
    const r = await supabase.from('equipment_orders').select('number, ordered_on').eq('player_id', id);
    if (r.error) return;
    const n = knownNumbers(((r.data ?? []) as { number: string | null; ordered_on: string | null }[]).map(x => ({ ...x, player_id: id }))).get(id);
    if (n) setNumber(cur => (cur.trim() ? cur : n));
  };
  const unavailable = kits ? Object.keys(pick).filter(kit => !kits.some(k => k.kit === kit)) : [];
  const removeUnavailable = () => setPick(p => Object.fromEntries(Object.entries(p).filter(([kit]) => kits?.some(k => k.kit === kit))));
  const total = (kits ?? []).reduce((s, k) => s + (pick[k.kit] ? k.price * pick[k.kit].quantity : 0), 0);
  const discError = settingNumberError(settings.values, 'equip.discPct') ?? settingNumberError(settings.values, 'equip.discRound');
  const toggle = (kit: string, checked?: boolean) => setPick(p => {
    const n = { ...p };
    if (checked ?? !p[kit]) n[kit] = p[kit] ?? { size: '', quantity: 1 };
    else delete n[kit];
    return n;
  });
  const save = async () => {
    if (!player || loadError || !kits || unavailable.length || !Object.keys(pick).length) return;
    setBusy(true);
    setErr(null);
    const lines = Object.entries(pick).map(([kit, v]) => ({ kit, size: v.size, quantity: v.quantity }));
    const r = await supabase.rpc('eq_create_order', { p: player.id, lines, insc, num: number, inst, loc, custom_total: custom.trim() !== '' ? num(custom) : null, req: orderKey.current });
    setBusy(false);
    if (r.error) return setErr(errText(r.error.message));
    onDone();
  };
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{tr('Новый заказ')}</h1>
      {player ? (
        <ListRow avatar={player.full_name} title={player.full_name} end={<button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 40 }} onClick={() => setPlayer(null)}>{tr('Сменить')}</button>} />
      ) : (
        <>
          <SearchInput label={tr('Найти игрока')} placeholder={tr('Фамилия или имя (от 2 букв)')} value={q} onChange={setQ} suggestions={found.map(f => f.full_name)} />
          {found.map(p => <ListRow key={p.id} avatar={p.full_name} title={p.full_name} onClick={() => { setPlayer(p); if (!loc.trim() && p.groups?.location) setLoc(p.groups.location); void prefillNumber(p.id); }} />)}
        </>
      )}
      <h3>{tr('Что заказываем')}</h3>
      {loadError ? <div className="ks-card"><p role="alert">{tr('Не удалось загрузить каталог экипировки.')}</p><button type="button" className="ks-btn secondary" onClick={refresh}>{tr('Повторить')}</button></div> : !kits ? <Loading /> : <>
      {sizesError && <div className="ks-card"><p role="alert">{tr('Не удалось загрузить размеры. Введите размер вручную или повторите.')}</p><button type="button" className="ks-btn secondary" onClick={refresh}>{tr('Повторить')}</button></div>}
      {sizesLoading && <p role="status">{tr('Загрузка…')}</p>}
      {unavailable.length > 0 && <div className="ks-card"><p role="alert">{tr('В каталоге больше нет выбранных вещей: {x}. Уберите их и проверьте состав и сумму заказа.', { x: unavailable.join(', ') })}</p><button type="button" className="ks-btn secondary" onClick={removeUnavailable}>{tr('Убрать недоступные вещи')}</button></div>}
      <ParentEquipmentCatalog kits={kits.map(k => ({ kit: k.kit, priceText: gel(k.price) }))} sizes={sizes} value="" selected={Object.keys(pick)} onPick={kit => toggle(kit)} label={tr('Что заказываем')} initiallyOpen allowMissingSizes sizesUnknown={sizesLoading || sizesError} />
      {kits.map(k => {
        const v = pick[k.kit];
        return (
          <div className="ks-card" key={k.kit}>
            <label className="ks-line" style={{ cursor: 'pointer' }}>
              <span><input type="checkbox" checked={!!v} onChange={e => toggle(k.kit, e.target.checked)} /> {k.kit}</span>
              <b>{gel(k.price)}</b>
            </label>
            {v && (
              <div className="two" style={{ marginTop: 8 }}>
                <EquipmentSizeSuggestions label={tr('Размер: {kit}', { kit: k.kit })} sizes={sizes[k.kit] ?? []} value={v.size} onChange={size => setPick(p => ({ ...p, [k.kit]: { ...v, size } }))} />
                <input aria-label={tr('Количество: {kit}', { kit: k.kit })} type="number" min={1} max={10} value={v.quantity} onChange={e => setPick(p => ({ ...p, [k.kit]: { ...v, quantity: Math.max(1, Math.min(10, Number(e.target.value) || 1)) } }))} />
              </div>
            )}
          </div>
        );
      })}</>}
      <label className="field">{tr('Надпись')}<input value={insc} maxLength={40} onChange={e => setInsc(e.target.value)} /></label>
      <label className="field">{tr('Номер')}<input value={number} maxLength={10} onChange={e => setNumber(e.target.value)} /></label>
      {numberNote && <p className="ks-callout" role="status">{numberNote}</p>}
      <label className="field">{tr('Локация')}<input value={loc} maxLength={40} onChange={e => setLoc(e.target.value)} /></label>
      <div style={{ marginTop: 12 }}><SwitchRow id="inst" label={tr('Рассрочка')} checked={inst} onChange={setInst} /></div>
      <label className="field">{tr('Своя сумма, ₾ (только если нужна не каталожная цена; иначе пусто)')}<input inputMode="decimal" value={custom} onChange={e => setCustom(e.target.value)} /></label>
      {discError && <p className="error">{tr('Скидка не рассчитана: исправьте настройку в «Настройках клуба». {discError}', { discError })}</p>}
      <p className="muted">{tr('По каталогу: {x}', { x: gel(total) })}</p>
      {custom.trim() === '' && <p className="muted">{tr('Скидку на комплект, если она положена, система посчитает сама после создания заказа.')}</p>}
      {err && <p className="error" style={{ marginBottom: 12 }}>{err}</p>}
      <button type="button" className="ks-btn" style={{ marginTop: 16 }} disabled={busy || !player || loadError || !kits || unavailable.length > 0 || Object.keys(pick).length === 0 || (custom.trim() !== '' && Number.isNaN(num(custom)))} onClick={() => void save()}>{tr('Создать заказ')}</button>
    </main>
  );
}
