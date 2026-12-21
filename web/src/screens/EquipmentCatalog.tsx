import { settingsClub, writeSetting } from '../lib/settingWrite';
import { useEffect, useState } from 'react';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { today, errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { ListRow } from '../ui/components';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';
import { EQUIPMENT_REQUIRED_KEY, EQUIPMENT_REQUIRED_TEXT } from '../lib/equipment';
import { tr } from '../i18n';
import { ONE_SIZE } from './ParentOrderForm';
import { gel, num, errText } from './equipmentOrder';
import { useEquipmentPhotos } from '../lib/equipmentPhoto';
import { EquipmentProductPhotoEditor } from './EquipmentProductPhotoEditor';

interface Kit { kit: string; price: number }

export function useCatalog() {
  const [kits, setKits] = useState<Kit[] | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    void supabase.from('equipment_catalog').select('kit, price, valid_from').lte('valid_from', today()).order('valid_from', { ascending: false }).then(r => {
      const seen = new Map<string, Kit>();
      ((r.data ?? []) as { kit: string; price: number }[]).forEach(k => { if (!seen.has(k.kit)) seen.set(k.kit, { kit: k.kit, price: Number(k.price) }); });
      setKits([...seen.values()].sort((a, b) => a.kit.localeCompare(b.kit, 'ru')));
    });
  }, [reload]);
  return { kits, refresh: () => setReload(n => n + 1) };
}

export function Catalog({ onBack }: { onBack: () => void }) {
  const { kits, refresh } = useCatalog();
  const [kit, setKit] = useState('');
  const [price, setPrice] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // Размеры позиций (#652): список по каждой вещи; «Единый» у вещи без размера (шапка).
  const [sizesBy, setSizesBy] = useState<Record<string, string[]>>({});
  const [sizesText, setSizesText] = useState('');
  const [sizesMsg, setSizesMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sizesReload, setSizesReload] = useState(0);
  // Пока размеры не загружены (или загрузка не удалась), редактировать их нельзя: пустое поле не должно стереть настроенный список.
  const [sizesState, setSizesState] = useState<'loading' | 'ok' | 'error'>('loading');
  useEffect(() => {
    let live = true;
    void Promise.resolve(supabase.rpc('eq_kit_sizes')).then((r: any) => {
      if (!live) return;
      if (!r || r.error) { setSizesState('error'); return; }
      const by: Record<string, string[]> = {};
      ((r.data ?? []) as { kit: string; size: string }[]).forEach(x => { (by[x.kit] ??= []).push(x.size); });
      setSizesBy(by);
      setSizesState('ok');
    }).catch(() => { if (live) setSizesState('error'); });
    return () => { live = false; };
  }, [sizesReload]);
  const [photoReload, setPhotoReload] = useState(0);
  const photos = useEquipmentPhotos(true, photoReload);
  const sizesReady = sizesState === 'ok';
  const pickKit = (k: Kit) => { if (!sizesReady) { setKit(k.kit); setPrice(String(k.price)); return; } setKit(k.kit); setPrice(String(k.price)); setSizesText((sizesBy[k.kit] ?? []).join(', ')); setSizesMsg(null); };
  const parsedSizes = sizesText.split(/[,;/\n]+/).map(x => x.trim()).filter(Boolean).filter((x, i, a) => a.findIndex(y => y.toLowerCase() === x.toLowerCase()) === i);
  const inCatalog = sizesReady && !!kits?.some(k => k.kit === kit.trim());
  const saveSizes = async () => {
    setBusy(true);
    const r = await supabase.rpc('eq_sizes_save', { k: kit.trim(), sizes: parsedSizes });
    setBusy(false);
    if (r.error) return setSizesMsg({ ok: false, text: errText(r.error.message) });
    setSizesMsg({ ok: true, text: parsedSizes.length ? tr('Размеры сохранены. Родитель увидит их при заказе.') : tr('Размеры убраны: родитель эту вещь заказать не сможет, пока их нет.') });
    setSizesReload(n => n + 1);
  };
  const save = async () => {
    setBusy(true);
    const r = await supabase.rpc('eq_catalog_save', { k: kit, pr: num(price), d: today() });
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: errText(r.error.message) });
    setMsg({ ok: true, text: tr('Сохранено. Старые заказы остаются по прежней цене.') });
    setKit('');
    setPrice('');
    refresh();
  };
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{tr('Каталог')}</h1>
      {!kits ? <Loading /> : kits.map(k => <ListRow key={k.kit} title={k.kit} sub={sizesReady ? [sizesBy[k.kit]?.length ? tr('Размеры: {x}', { x: sizesBy[k.kit].join(', ') }) : tr('Размеры не заданы')] : undefined} end={<b>{gel(k.price)}</b>} onClick={() => pickKit(k)} />)}
      <h3>{tr('Позиция и цена')}</h3>
      <p className="muted">{tr('Выберите позицию выше, чтобы изменить цену, или введите новое название. Новая цена действует с сегодняшнего дня.')}</p>
      <label className="field">{tr('Название')}<input value={kit} maxLength={80} onChange={e => setKit(e.target.value)} /></label>
      <label className="field">{tr('Цена, ₾')}<input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} /></label>
      {msg && <p className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}
      <button type="button" className="ks-btn" disabled={busy || !kit.trim() || price.trim() === '' || Number.isNaN(num(price))} onClick={() => void save()}>{tr('Сохранить')}</button>
      <h3>{tr('Размеры')}</h3>
      <p className="muted">{tr('Выберите позицию выше и перечислите размеры через запятую (например: 28-30, 31-33, 34-36). Для вещи без размера (шапка) напишите: {oneSize}, родитель выберет ее без размера. Без размеров вещь родитель заказать не сможет.', { oneSize: ONE_SIZE })}</p>
      <label className="field">{tr('Размеры')}<input aria-label={tr('Размеры позиции')} value={sizesText} disabled={!inCatalog} onChange={e => setSizesText(e.target.value)} /></label>
      {sizesState === 'loading' && <p className="muted">{tr('Загружаю размеры…')}</p>}
      {sizesState === 'error' && <p className="error">{tr('Не удалось загрузить размеры, поэтому менять их сейчас нельзя.')} <button type="button" className="ks-btn secondary" onClick={() => { setSizesState('loading'); setSizesReload(n => n + 1); }}>{tr('Повторить')}</button></p>}
      {sizesReady && kit.trim() && !kits?.some(k => k.kit === kit.trim()) && <p className="muted">{tr('Сначала сохраните позицию с ценой, потом задайте размеры.')}</p>}
      {sizesMsg && <p className={sizesMsg.ok ? 'muted' : 'error'}>{sizesMsg.text}</p>}
      <button type="button" className="ks-btn secondary" disabled={busy || !inCatalog} onClick={() => void saveSizes()}>{tr('Сохранить размеры')}</button>
      <EquipmentProductPhotoEditor kit={kit} inCatalog={!!kits?.some(k => k.kit === kit.trim())} uploaded={photos[kit.trim()]} onChanged={() => setPhotoReload(n => n + 1)} />
    </main>
  );
}

// Требование к тренировочной форме (#240): текст в club_settings, его видит родитель; правит администратор.
export function RequirementEditor({ onBack }: { onBack: () => void }) {
  const [clubId, setClubId] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    void (async () => {
      const { id: cid, error: clubError } = await settingsClub();
      if (clubError) return setError(errMsg(clubError));
      if (!cid) return setError(tr('Клуб не найден'));
      setClubId(cid);
      const r = await supabase.from('club_settings').select('value').eq('club_id', cid).eq('key', EQUIPMENT_REQUIRED_KEY).eq('scope', '').maybeSingle();
      if (r.error) return setError(errMsg(r.error));
      setText(((r.data as { value: string } | null)?.value ?? '').trim() || EQUIPMENT_REQUIRED_TEXT);
    })();
  }, []);
  const save = async () => {
    if (!clubId || text === null) return;
    setBusy(true);
    setMsg(null);
    const r = await writeSetting(clubId, EQUIPMENT_REQUIRED_KEY, '', text.trim());
    setBusy(false);
    setMsg(r.error ? { ok: false, text: tr('Не удалось сохранить текст.') } : { ok: true, text: tr('Текст сохранен. Родители увидят его сразу.') });
  };
  if (error) return <Failure title={tr('Не удалось загрузить текст')} text={error} onRetry={() => { setError(null); onBack(); }} />;
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{tr('Требование к форме')}</h1>
      <p className="muted">{tr('Этот текст видят родители в экипировке. Пишите только утвержденные условия: сроки, состав и цены без согласования не добавляйте.')}</p>
      {text === null ? <Loading /> : (
        <>
          <ExpandableTextarea label={tr('Требование к форме')} rows={6} maxLength={1000} value={text} onChange={setText} />
          {msg && <p className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}
          <button type="button" className="ks-btn" disabled={busy || !text.trim()} onClick={() => void save()}>{tr('Сохранить')}</button>
          <div style={{ height: 8 }} />
          <button type="button" className="ks-btn secondary" disabled={busy || text === EQUIPMENT_REQUIRED_TEXT} onClick={() => setText(EQUIPMENT_REQUIRED_TEXT)}>{tr('Вернуть утвержденный текст')}</button>
        </>
      )}
    </main>
  );
}
