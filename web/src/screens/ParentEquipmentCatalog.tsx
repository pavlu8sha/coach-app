import { useState } from 'react';
import { tr } from '../i18n';
import { defaultPhoto } from '../lib/photos';
import {NavSvg} from '../ui/components';
import type {ProductPhotoMap,ProductPhotoView} from '../lib/useEquipmentProductPhotos';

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

// Стандартные картинки грузятся, пока строк каталога еще нет: иначе строки появляются с пустыми местами.
export function preloadDefaultProductPhotos():void{
  for(const key of new Set(PHOTO_BY_KIT.values())){const img=new Image();img.src=defaultPhoto(key);}
}

// Без key от ID или версии фото: смена key удаляет готовую картинку, и на iPhone она моргает.
export function ProductThumbnail({photo,fallback,size,label}:{photo?:ProductPhotoView;fallback?:string;size?:number;label?:string}){
  const [failed,setFailed]=useState<string[]>([]);
  const custom=photo?.src;
  const src=custom&&!failed.includes(custom)?custom:fallback&&!failed.includes(fallback)?fallback:undefined;
  return <span className="ks-shop-photo" style={size?{width:size,height:size,flex:'0 0 auto'}:undefined}>
    {src?<img src={src} alt={label??''} loading={size?undefined:'lazy'} onError={()=>setFailed(prev=>[...prev,src])} style={src===custom?{objectFit:'contain'}:undefined}/>:size&&size<=56?<span aria-hidden="true"><NavSvg icon="package" size={24}/></span>:<small>{tr('Нет фото товара')}</small>}
  </span>;
}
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
