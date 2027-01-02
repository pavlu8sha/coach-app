import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { tr } from '../i18n';
import { defaultPhoto } from '../lib/photos';
import { BackNav } from '../ui/nav';
import { useBodyScrollLock } from '../ui/ConfirmSheet';
import { equipmentPhotoKey } from '../lib/equipmentPhotoDefaults';
import { ProductThumbnail } from '../ui/ProductThumbnail';
import type { ProductPhotoView } from '../lib/useEquipmentProductPhotos';
import './ParentProductDetail.css';

export type ProductSelection = { kit: string; size: string; quantity: number };

/** A local choice of product, size and quantity only. The enclosing form owns the draft and all
 * order logic; this screen neither writes to the server nor calculates prices independently. */
export default function ParentProductDetail({ kit, childName, lineLabel, unitPrice, totalPrice, available, sizes, loading, failed, photo, photoFailed, initial, onRefresh, onRefreshPhotos, onBack, onPick }: {
  kit: string; childName: string; lineLabel: string; unitPrice: string; totalPrice: (quantity: number) => string;
  available: boolean; sizes: readonly string[]; loading: boolean; failed: boolean; photo?: ProductPhotoView; photoFailed: boolean;
  initial: ProductSelection; onRefresh: () => void; onRefreshPhotos: () => void; onBack: () => void; onPick: (selection: ProductSelection) => void;
}) {
  const headingId = useId();
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [choice, choose] = useState(() => initial.kit === kit && sizes.includes(initial.size) ? initial.size : sizes.length === 1 ? sizes[0] : '');
  const [quantity, setQuantity] = useState(initial.quantity);
  const [removedSize, setRemovedSize] = useState(false);
  const validSize = sizes.includes(choice) && choice !== '';
  const ready = available && !loading && !failed;
  const canPick = ready && validSize && Number.isInteger(quantity) && quantity >= 1 && quantity <= 10;
  // Don't silently substitute a different size after catalog refresh.
  useEffect(() => {
    if (ready && choice && !validSize) { choose(''); setRemovedSize(true); }
  }, [ready, choice, validSize]);
  useBodyScrollLock();
  useEffect(() => { heading.current?.focus(); }, []);
  const keyHandler = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onBack(); }
    if (e.key !== 'Tab') return;
    const focusable = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),[tabindex="0"]') ?? []);
    if (!focusable.length) { e.preventDefault(); heading.current?.focus(); return; }
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  const key = equipmentPhotoKey(kit);
  return createPortal(
    <div className="ks-product-detail-overlay" role="dialog" aria-modal="true" aria-labelledby={headingId} onKeyDown={keyHandler}>
      <section className="ks-card ks-product-detail" ref={panel}>
        <div className="ks-product-detail-body">
        <BackNav localConfirmation onBack={onBack} />
        <header className="ks-product-detail-context">
          <div><span className="ks-muted">{tr('Ребенок')}: <b>{childName}</b></span>
          <span className="ks-muted">{lineLabel}</span></div>
          <button type="button" className="ks-btn secondary sm" aria-label={tr('Обновить каталог')} disabled={loading} onClick={onRefresh}>{tr('Обновить')}</button>
        </header>
        <div className="ks-product-detail-hero">
          <ProductThumbnail photo={photo} fallback={key ? defaultPhoto(key) : undefined} label={tr(kit)} />
        </div>
        <div className="ks-product-detail-title">
          <h2 id={headingId} ref={heading} tabIndex={-1}>{tr(kit)}</h2>
          <div><b>{unitPrice}</b><small>{tr('Цена за единицу')}</small></div>
        </div>
        {photoFailed && <p className="ks-muted" role="status">{tr('Не удалось загрузить фото товаров.')} <button className="ks-link" type="button" onClick={onRefreshPhotos}>{tr('Повторить загрузку фото')}</button></p>}
        {loading ? <p role="status" className="ks-muted">{tr('Загрузка…')}</p>
          : failed ? <p role="alert">{tr('Не удалось загрузить каталог экипировки.')}</p>
          : !available ? <p role="alert">{tr('Этой вещи нет в каталоге.')}</p>
          : !sizes.length ? <p role="alert">{tr('Размеры не заданы')}</p> : (
            <section aria-label={tr('Размер')} className="ks-product-detail-options">
              <h3>{tr('Размер')}</h3>
              {removedSize && !validSize && <p role="alert">{tr('Размер указан неверно: выберите размер из списка.')}</p>}
              {sizes.length === 1 && validSize
                ? <b className="ks-product-detail-one">{sizes[0] === 'Единый' ? tr('Один размер для всех') : sizes[0]}</b>
                : <div className="ks-product-detail-sizes" role="group" aria-label={tr('Размер')}>
                    {sizes.map(size => <button key={size} type="button" className="ks-btn secondary" aria-pressed={choice === size} onClick={() => { choose(size); setRemovedSize(false); }}>{size === 'Единый' ? tr('Один размер для всех') : size}</button>)}
                  </div>}
            </section>
          )}
        <section className="ks-product-detail-quantity" aria-label={tr('Количество')}>
          <h3>{tr('Количество')}</h3>
          <div className="ks-product-detail-stepper">
            <button type="button" className="ks-btn secondary" aria-label={tr('Уменьшить количество')} disabled={quantity <= 1} onClick={() => setQuantity(n => Math.max(1, n - 1))}>−</button>
            <output aria-live="polite">{quantity}</output>
            <button type="button" className="ks-btn secondary" aria-label={tr('Увеличить количество')} disabled={quantity >= 10} onClick={() => setQuantity(n => Math.min(10, n + 1))}>+</button>
          </div>
        </section>
        </div>
        <footer className="ks-product-detail-footer">
          <div className="ks-product-detail-total">
            <span>{tr('По каталогу:')}</span>
            <b>{ready ? totalPrice(quantity) : '—'}</b>
          </div>
          <p className="ks-muted">{tr('Скидку за комплект посчитает клуб.')}</p>
          <button type="button" className="ks-btn" disabled={!canPick} onClick={() => { if (canPick) onPick({ kit, size: choice, quantity }); }}>{tr('Добавить в заказ')}</button>
        </footer>
      </section>
    </div>, document.body);
}
