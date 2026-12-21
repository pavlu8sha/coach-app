import { useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { removeProductPhoto, saveProductPhoto, shrinkProductPhoto } from '../lib/equipmentPhoto';
import { ProductPhoto } from './ParentEquipmentCatalog';

// Фото выбранной позиции каталога (#1329): выбрать, посмотреть превью, сохранить, заменить или убрать. Пока не нажато «Сохранить фото», в базу ничего не уходит.
export function EquipmentProductPhotoEditor({ kit, inCatalog, uploaded, onChanged }: { kit: string; inCatalog: boolean; uploaded?: string; onChanged: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ base64: string; preview: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const name = kit.trim();
  // Другая позиция: выбранный, но не сохраненный файл сбрасывается.
  useEffect(() => { setPending(null); setMsg(null); if (input.current) input.current.value = ''; }, [name]);
  const clearPending = () => { setPending(null); if (input.current) input.current.value = ''; };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setMsg(null);
    setBusy(true);
    const r = await shrinkProductPhoto(file);
    setBusy(false);
    if ('error' in r) { clearPending(); return setMsg({ ok: false, text: r.error }); }
    setPending(r);
  };
  const save = async () => {
    if (!pending) return;
    setBusy(true);
    setMsg(null);
    const err = await saveProductPhoto(name, pending.base64);
    setBusy(false);
    if (err) return setMsg({ ok: false, text: err });
    clearPending();
    setMsg({ ok: true, text: tr('Фото сохранено. Родитель увидит его сразу.') });
    onChanged();
  };
  const remove = async () => {
    setBusy(true);
    setMsg(null);
    const err = await removeProductPhoto(name);
    setBusy(false);
    if (err) return setMsg({ ok: false, text: err });
    setMsg({ ok: true, text: tr('Фото убрано.') });
    onChanged();
  };

  return (
    <section aria-label={tr('Фото товара')}>
      <h3>{tr('Фото товара')}</h3>
      <p className="muted">{tr('Выберите позицию выше, затем фото с телефона: оно уменьшится автоматически. Родитель видит его в каталоге при заказе.')}</p>
      {inCatalog ? (
        <div className="ks-card" style={{ maxWidth: 220 }}>
          {pending
            ? <span className="ks-shop-photo"><img src={pending.preview} alt={tr('Новое фото: {x}', { x: name })} /></span>
            : <ProductPhoto kit={name} uploaded={uploaded} />}
        </div>
      ) : <p className="muted">{tr('Сначала сохраните позицию с ценой и выберите ее в списке.')}</p>}
      {pending && <p className="muted">{tr('Это превью. Нажмите «Сохранить фото», чтобы родители его увидели.')}</p>}
      {msg && <p className={msg.ok ? 'muted' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      <input ref={input} type="file" accept="image/*" hidden aria-label={tr('Файл фото товара')} onChange={e => void pick(e.target.files?.[0])} />
      <button type="button" className="ks-btn secondary" disabled={busy || !inCatalog} onClick={() => input.current?.click()}>{uploaded || pending ? tr('Выбрать другое фото') : tr('Выбрать фото')}</button>
      <div style={{ height: 8 }} />
      <button type="button" className="ks-btn" disabled={busy || !pending} onClick={() => void save()}>{tr('Сохранить фото')}</button>
      {pending && <><div style={{ height: 8 }} /><button type="button" className="ks-btn secondary" disabled={busy} onClick={clearPending}>{tr('Отменить')}</button></>}
      <div style={{ height: 8 }} />
      <button type="button" className="ks-btn secondary" disabled={busy || !uploaded || !!pending} onClick={() => void remove()}>{tr('Убрать фото')}</button>
    </section>
  );
}
