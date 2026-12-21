import { useState } from 'react';
import { tr } from '../i18n';
import { defaultPhoto } from '../lib/photos';
import { useEquipmentPhotos } from '../lib/equipmentPhoto';

// The size catalog (0237) uses «форма», while the club showcase also uses «комплект».
// Match only these documented aliases. Never change the actual order or size lookup key.
const PHOTO_BY_KIT = new Map([
  ['тренировочная форма', 'kit-train'], ['тренировочный комплект', 'kit-train'],
  ['игровая форма', 'kit-game'], ['игровой комплект', 'kit-game'],
  ['вратарская форма', 'kit-gk'], ['вратарский комплект', 'kit-gk'],
  ['спортивный костюм', 'suit'], ['дождевик', 'rain-front'],
  ['термобелье', 'kit-thermal'], ['термобель\u0451', 'kit-thermal'], ['шапка', 'kit-beanie'],
]);

/** Встроенное фото позиции (путь в приложении) или undefined. */
export const bundledProductPhoto = (kit: string): string | undefined => {
  const key = PHOTO_BY_KIT.get(kit.trim().replace(/\s+/g, ' ').toLowerCase());
  return key ? defaultPhoto(key) : undefined;
};

export function ProductPhoto({ kit, uploaded }: { kit: string; uploaded?: string }) {
  const [failed, setFailed] = useState<string[]>([]);
  // Фото, загруженное администратором для этой позиции своего клуба (0357), иначе встроенное; legacy club_photos тут не участвует (ключ глобальный).
  const bundled = bundledProductPhoto(kit);
  const src = [uploaded, bundled].find(x => x && !failed.includes(x));
  return <span className="ks-shop-photo">
    {src
      ? <img src={src} alt="" loading="lazy" onError={() => setFailed(f => [...f, src])} />
      : <small>{tr('Нет фото товара')}</small>}
  </span>;
}

export function ParentEquipmentCatalog({ kits, sizes, value, onPick, label, initiallyOpen }: {
  kits: { kit: string; priceText: string }[];
  sizes: Record<string, string[]>;
  value: string;
  onPick: (kit: string) => void;
  label: string;
  initiallyOpen: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const uploaded = useEquipmentPhotos(open && kits.length > 0);
  if (kits.length === 0) return null;
  return <details className="ks-shop-catalog" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{tr('Каталог с фото')}</summary>
    <div className="ks-shop-grid" role="group" aria-label={tr("Каталог: {x}", { x: label })}>
      {kits.map(({ kit, priceText }) => {
        const unavailable = !sizes[kit]?.length && kit !== value;
        return (
          <button key={kit} type="button" className="ks-shop-product" aria-pressed={kit === value} disabled={unavailable} onClick={() => onPick(kit)}>
            <ProductPhoto kit={kit} uploaded={uploaded[kit]} />
            <span className="ks-shop-product-name">{tr(kit)}</span>
            <b>{priceText}</b>
            {unavailable && <small className="ks-muted">{tr('Размеры не заданы')}</small>}
          </button>
        );
      })}
    </div>
  </details>;
}
