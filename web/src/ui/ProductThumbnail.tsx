import { useState } from 'react';
import { tr } from '../i18n';
import {NavSvg} from './components';
import type {ProductPhotoView} from '../lib/useEquipmentProductPhotos';

// Без key от ID или версии фото: смена key удаляет готовую картинку, и на iPhone она моргает.
export function ProductThumbnail({photo,fallback,size,label}:{photo?:ProductPhotoView;fallback?:string;size?:number;label?:string}){
  const [failed,setFailed]=useState<string[]>([]);
  const custom=photo?.src;
  const src=custom&&!failed.includes(custom)?custom:fallback&&!failed.includes(fallback)?fallback:undefined;
  return <span className="ks-shop-photo" style={size?{width:size,height:size,flex:'0 0 auto'}:undefined}>
    {src?<img src={src} alt={label??''} loading={size?undefined:'lazy'} onError={()=>setFailed(prev=>[...prev,src])} style={src===custom?{objectFit:'contain'}:undefined}/>:size&&size<=56?<span aria-hidden="true"><NavSvg icon="package" size={24}/></span>:<small>{tr('Нет фото товара')}</small>}
  </span>;
}
