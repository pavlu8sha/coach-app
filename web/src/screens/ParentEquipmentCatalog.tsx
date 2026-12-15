import { useState } from 'react';
import { tr } from '../i18n';
import { defaultPhoto } from '../lib/photos';

// These photographs already exist in the app and in the approved shop mockup.
// Match exact catalog names; do not infer that a similarly named custom item uses the same photo.
const PHOTO_BY_KIT = new Map([
  ['Тренировочный комплект', 'kit-train'],
  ['Игровой комплект', 'kit-game'],
  ['Вратарский комплект', 'kit-gk'],
  ['Спортивный костюм', 'suit'],
  ['Дождевик', 'rain-front'],
]);

function ProductPhoto({ kit }: { kit: string }) {
  const [failed, setFailed] = useState(false);
  const key = PHOTO_BY_KIT.get(kit);
  return <span className="ks-shop-photo">
    {key && !failed
      ? <img src={defaultPhoto(key)} alt="" loading="lazy" onError={() => setFailed(true)} />
      : <small>{tr('Нет фото товара')}</small>}
  </span>;
}

export function ParentEquipmentCatalog({ kits, sizes, value, onPick, label, initiallyOpen }: {
  kits: { kit: string; price: number }[];
  sizes: Record<string, string[]>;
  value: string;
  onPick: (kit: string) => void;
  label: string;
  initiallyOpen: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  if (kits.length === 0) return null;
  return <details className="ks-shop-catalog" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{tr('Каталог с фото')}</summary>
    <div className="ks-shop-grid" role="group" aria-label={tr("Каталог: {x}", { x: label })}>
      {kits.map(({ kit, price }) => {
        const unavailable = !sizes[kit]?.length && kit !== value;
        return (
          <button key={kit} type="button" className="ks-shop-product" aria-pressed={kit === value} disabled={unavailable} onClick={() => onPick(kit)}>
            <ProductPhoto kit={kit} />
            <span className="ks-shop-product-name">{tr(kit)}</span>
            <b>{price} ₾</b>
            {unavailable && <small className="ks-muted">{tr('Размеры не заданы')}</small>}
          </button>
        );
      })}
    </div>
  </details>;
}
