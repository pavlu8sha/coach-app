import {useEffect,useRef,useState} from 'react';
import {tr} from '../i18n';
import {supabase} from '../lib/supabase';
import {ConfirmSheet} from '../ui/ConfirmSheet';
import {prepareEquipmentProductPhoto,ProductPhotoError,type PreparedProductPhoto} from '../lib/equipmentProductPhoto';
import type {ProductPhotoView} from '../lib/useEquipmentProductPhotos';
import {ProductThumbnail} from './ParentEquipmentCatalog';

export default function EquipmentProductPhotoEditor({product,productName,ready,fallback,onChanged,unavailableText}:{product?:ProductPhotoView;productName:string;ready:boolean;fallback?:string;onChanged:(id:string)=>void;unavailableText?:string;}){
  const input=useRef<HTMLInputElement>(null),live=useRef(true),lock=useRef(false);
  const [pending,setPending]=useState<PreparedProductPhoto|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[status,setStatus]=useState<string|null>(null);
  const [confirm,setConfirm]=useState<'replace'|'remove'|null>(null),[retry,setRetry]=useState<'save'|'remove'|null>(null);
  const enabled=ready&&!!product,hasPhoto=!!product?.photo_version;
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  function clear(){setPending(null);setError(null);setStatus(null);setConfirm(null);setRetry(null);if(input.current)input.current.value='';}
  async function pick(file:File|undefined){
    if(!enabled||!file||lock.current)return;
    lock.current=true;setBusy(true);setError(null);setStatus(null);setPending(null);setRetry(null);
    try{const photo=await prepareEquipmentProductPhoto(file);if(live.current)setPending(photo);}
    catch(e){if(live.current)setError(e instanceof ProductPhotoError&&e.kind==='size'?tr('Не удалось уменьшить фото до 200 КБ. Выберите другое.'):tr('Не удалось подготовить фото. Выберите другой файл.'));}
    finally{lock.current=false;if(live.current){setBusy(false);if(input.current)input.current.value='';}}
  }
  async function save(){
    if(!enabled||!product||!pending||lock.current)return;
    const id=product.product_id;
    lock.current=true;setBusy(true);setError(null);setStatus(null);setConfirm(null);setRetry(null);
    try{
      const r=await supabase.rpc('eq_product_photo_set',{p_product:id,p_photo:pending.base64});
      if(r.error?.code==='P0002'){if(live.current){clear();setError(tr('Позиция изменилась. Выберите ее в каталоге заново.'));}onChanged(id);return;}
      if(r.error||typeof r.data!=='string'||!r.data)throw Error('save');
      if(live.current){clear();setStatus(tr('Фото сохранено.'));}
      // Authoritative version and canonical JPEG are read back, not the local preview.
      onChanged(id);
    }catch{if(live.current){setError(tr('Не удалось сохранить фото. Можно повторить.'));setRetry('save');}}
    finally{lock.current=false;if(live.current)setBusy(false);}
  }
  async function remove(){
    if(!enabled||!product||!hasPhoto||lock.current)return;
    const id=product.product_id;
    lock.current=true;setBusy(true);setError(null);setStatus(null);setConfirm(null);setRetry(null);
    try{
      const r=await supabase.rpc('eq_product_photo_remove',{p_product:id});
      if(r.error?.code==='P0002'){if(live.current){clear();setError(tr('Позиция изменилась. Выберите ее в каталоге заново.'));}onChanged(id);return;}
      if(r.error||typeof r.data!=='boolean')throw Error('remove');
      if(live.current){clear();setStatus(tr('Фото убрано.'));}
      onChanged(id);
    }catch{if(live.current){setError(tr('Не удалось убрать фото. Можно повторить.'));setRetry('remove');}}
    finally{lock.current=false;if(live.current)setBusy(false);}
  }
  return <section className="ks-card" aria-label={tr('Фото товара')} style={{display:'grid',gap:12,minWidth:0,overflowWrap:'anywhere'}}>
    <h3 style={{margin:0}}>{tr('Фото товара')}</h3>
    {!enabled&&<p className="muted" role="status">{unavailableText??tr('Сначала сохраните позицию, затем выберите ее в каталоге.')}</p>}
    <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap'}}>
      <ProductThumbnail photo={ready?product:undefined} fallback={fallback} size={112} label={tr('Текущее фото товара')}/>
      {pending&&<span className="ks-shop-photo" style={{width:112,height:112}}><img alt={tr('Новое фото товара')} src={pending.preview} width={112} height={112} style={{objectFit:'contain'}}/></span>}
    </div>
    <input ref={input} type="file" accept="image/*" hidden aria-label={tr('Файл фото товара')} disabled={!enabled||busy} onChange={e=>void pick(e.target.files?.[0])}/>
    <button type="button" className="ks-btn secondary" disabled={!enabled||busy} onClick={()=>input.current?.click()}>{hasPhoto||pending?tr('Выбрать другое фото'):tr('Выбрать фото')}</button>
    {busy&&<p role="status">{tr('Загрузка…')}</p>}
    {pending&&<div className="ks-actions" style={{display:'flex',gap:8,flexWrap:'wrap'}}>
      <button type="button" className="ks-btn" style={{flex:'1 1 128px'}} disabled={!enabled||busy} onClick={()=>hasPhoto?setConfirm('replace'):void save()}>{tr('Сохранить фото')}</button>
      <button type="button" className="ks-btn secondary" style={{flex:'1 1 128px'}} disabled={busy} onClick={clear}>{tr('Отмена')}</button>
    </div>}
    <button type="button" className="ks-btn secondary" disabled={!enabled||busy||!hasPhoto||!!pending} onClick={()=>setConfirm('remove')}>{tr('Убрать фото')}</button>
    {status&&<p role="status">{status}</p>}
    {error&&<p className="error" role="alert">{error}</p>}
    {retry&&<button type="button" className="ks-btn secondary" disabled={!enabled||busy} onClick={()=>retry==='save'?(hasPhoto?setConfirm('replace'):void save()):setConfirm('remove')}>{tr('Повторить действие с фото')}</button>}
    {confirm&&<ConfirmSheet title={confirm==='replace'?tr('Заменить фото товара?'):tr('Убрать фото товара?')} lines={[[tr('Товар'),productName]]} note={tr('Изменится только фото товара. Цена, размеры и заказы не меняются.')} confirmLabel={confirm==='replace'?tr('Заменить фото'):tr('Убрать фото')} cancelLabel={tr('Отмена')} busy={busy} danger={confirm==='remove'} onConfirm={()=>void(confirm==='replace'?save():remove())} onCancel={()=>setConfirm(null)}/>}
  </section>;
}
