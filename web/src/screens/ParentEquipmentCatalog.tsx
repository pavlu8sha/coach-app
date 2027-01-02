import { useState } from 'react';
import { tr } from '../i18n';
import { defaultPhoto } from '../lib/photos';
import { equipmentPhotoKey } from '../lib/equipmentPhotoDefaults';
import { ProductThumbnail } from '../ui/ProductThumbnail';
import type {ProductPhotoMap,ProductPhotoView} from '../lib/useEquipmentProductPhotos';

function ProductPhoto({kit,photo}:{kit:string;photo?:ProductPhotoView}){
  const key=equipmentPhotoKey(kit);
  return <ProductThumbnail photo={photo} fallback={key?defaultPhoto(key):undefined}/>;
}

export function ParentEquipmentCatalog({ kits, sizes, value, onPick, onPreview, label, initiallyOpen, selected, allowMissingSizes = false, sizesUnknown = false, productPhotos }: {
  kits: { kit: string; priceText: string }[];
  sizes: Record<string, string[]>;
  value: string;
  onPick: (kit: string) => void;
  /** Parent-only detail; admin users keep the existing immediate choice. */
  onPreview?: (kit: string, trigger: HTMLButtonElement) => void;
  label: string;
  initiallyOpen: boolean;
  selected?: readonly string[];
  allowMissingSizes?: boolean;
  sizesUnknown?: boolean;
  productPhotos?: ProductPhotoMap;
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
          <button key={kit} type="button" className="ks-shop-product" aria-pressed={pressed} disabled={unavailable} onClick={e => onPreview ? onPreview(kit, e.currentTarget) : onPick(kit)}>
            <ProductPhoto kit={kit} photo={productPhotos?.get(kit)} />
            <span className="ks-shop-product-name">{tr(kit)}</span>
            <b>{priceText}</b>
            {missing && <small className="ks-muted">{tr('Размеры не заданы')}</small>}
          </button>
        );
      })}
    </div>
  </details>;
}
