import { useState } from 'react';
import { tr } from '../i18n';
import { defaultPhoto } from '../lib/photos';

// The size catalog (0237) uses «форма», while the club showcase also uses «комплект».
// Match only these documented aliases. Never change the actual order or size lookup key.
const PHOTO_BY_KIT = new Map([
  ['тренировочная форма', 'kit-train'], ['тренировочный комплект', 'kit-train'],
  ['игровая форма', 'kit-game'], ['игровой комплект', 'kit-game'],
  ['вратарская форма', 'kit-gk'], ['вратарский комплект', 'kit-gk'],
  ['спортивный костюм', 'suit'], ['дождевик', 'rain-front'],
  ['термобелье', 'kit-thermal'], ['термобель\u0451', 'kit-thermal'], ['шапка', 'kit-beanie'],
]);

export const equipmentPhotoKey = (kit: string) => PHOTO_BY_KIT.get(kit.trim().replace(/\s+/g, ' ').toLowerCase());

function ProductPhoto({ kit }: { kit: string }) {
  const [failed, setFailed] = useState(false);
  // Only bundled product photos: legacy club_photos has a global key, not a club-scoped override.
  const key = equipmentPhotoKey(kit);
  return <span className="ks-shop-photo">
    {key && !failed
      ? <img src={defaultPhoto(key)} alt="" loading="lazy" onError={() => setFailed(true)} />
      : <small>{tr('Нет фото товара')}</small>}
  </span>;
}

export function ParentEquipmentCatalog({ kits, sizes, value, onPick, label, initiallyOpen, selected, allowMissingSizes = false, sizesUnknown = false }: {
  kits: { kit: string; priceText: string }[];
  sizes: Record<string, string[]>;
  value: string;
  onPick: (kit: string) => void;
  label: string;
  initiallyOpen: boolean;
  selected?: readonly string[];
  allowMissingSizes?: boolean;
  sizesUnknown?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  if (kits.length === 0) return null;
  return <details className="ks-shop-catalog" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{tr('Каталог с фото')}</summary>
    <div className="ks-shop-grid" role="group" aria-label={tr("Каталог: {x}", { x: label })}>
      {kits.map(({ kit, priceText }) => {
        const missing = !sizesUnknown && !sizes[kit]?.length;
        const pressed = selected ? selected.includes(kit) : kit === value;
        const unavailable = missing && !allowMissingSizes && !pressed;
        return (
          <button key={kit} type="button" className="ks-shop-product" aria-pressed={pressed} disabled={unavailable} onClick={() => onPick(kit)}>
            <ProductPhoto kit={kit} />
            <span className="ks-shop-product-name">{tr(kit)}</span>
            <b>{priceText}</b>
            {missing && <small className="ks-muted">{tr('Размеры не заданы')}</small>}
          </button>
        );
      })}
    </div>
  </details>;
}
