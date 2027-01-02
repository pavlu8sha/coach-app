import { ConfirmSheet } from '../ui/ConfirmSheet';
import { BackNav } from '../ui/nav';
import { tr } from '../i18n';
import { currentClubContent } from '../lib/clubProfile';
import { equipmentPhotoKey } from '../lib/equipmentPhotoDefaults';
import { ProductThumbnail } from '../ui/ProductThumbnail';
import type {ProductPhotoMap} from '../lib/useEquipmentProductPhotos';
import {defaultPhoto} from '../lib/photos';
import OrderLinePhoto from './OrderLinePhoto';
import type { ExtraKid, FormLine } from './ParentOrderForm';

/** Read-only review of the existing form. There is no price/discount calculation here. */
export default function ParentOrderReview({ childrenOrders, amountOf, amountByOrder, total, confirmDisabled, onBack, onConfirm, productPhotos }: {
  childrenOrders: (ExtraKid & { name: string })[];
  amountOf: (line: FormLine) => string;
  amountByOrder: (lines: FormLine[]) => string;
  total: string;
  confirmDisabled: boolean;
  productPhotos?:ProductPhotoMap;
  onBack: () => void;
  onConfirm: () => void;
}) {
  // Only the existing cached passport; opening review must not start a new data read.
  const ownProducts = currentClubContent() === 'own';
  return <ConfirmSheet title={tr('Подтверждение')} confirmLabel={tr('Подтвердить')} cancelLabel={tr('Назад')} confirmDisabled={confirmDisabled} onCancel={onBack} onConfirm={onConfirm}>
    {/* Keep the review above the equipment route in the common Back stack; the sheet already has a cancel button. */}
    <BackNav localConfirmation hideFallback onBack={onBack} />
    <div style={{ display: 'grid', gap: 12, minWidth: 0, overflowWrap: 'anywhere', margin: '12px 0' }}>
      {childrenOrders.map(x => (
        <section key={x.player} aria-label={x.name} style={{ display: 'grid', minWidth: 0, gap: 8, paddingBottom: 10, borderBottom: '1px solid var(--ks-border)' }}>
          <b>{x.name}</b>
          <ul className="ks-order-history-lines" role="list">
            {x.lines.map((l, i) => {
              const photoKey = ownProducts ? equipmentPhotoKey(l.kit) : undefined;
              return <li key={i}>
                {productPhotos?.get(l.kit)?.src?<ProductThumbnail key={productPhotos.get(l.kit)?.photo_version??''} photo={productPhotos.get(l.kit)} fallback={photoKey?defaultPhoto(photoKey):undefined} size={56}/>:<OrderLinePhoto key={photoKey ?? ''} photoKey={photoKey} />}
                <div style={{ minWidth: 0 }}>
                  <b>{tr(l.kit)}</b>
                  <div className="ks-muted">
                    {l.size === 'Единый' ? tr('Один размер для всех') : <>{tr('Размер')}: {l.size}</>}
                    {' · '}{tr('Количество')}: {l.quantity}
                  </div>
                  <b>{amountOf(l)}</b>
                </div>
              </li>;
            })}
          </ul>
          {x.insc && <div className="ks-muted">{tr('Надпись')}: {x.insc}</div>}
          {x.num && <div className="ks-muted">{tr('Номер')}: {x.num}</div>}
          {childrenOrders.length > 1 && <div>{tr('По каталогу:')} <b>{amountByOrder(x.lines)}</b></div>}
        </section>
      ))}
      <div>{tr('По каталогу:')} <b>{total}</b><p className="ks-muted" style={{ margin: '4px 0 0' }}>{tr('Скидку за комплект посчитает клуб.')}</p></div>
    </div>
  </ConfirmSheet>;
}
