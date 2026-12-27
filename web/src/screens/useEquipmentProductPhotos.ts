import {useEffect,useRef,useState} from 'react';
import {supabase} from '../lib/supabase';

type Product={product_id:string;kit:string;photo_version:string|null};
type Photo={product_id:string;photo_version:string;photo:string};
export type ProductPhotoView=Product&{src?:string};
export type ProductPhotoMap=ReadonlyMap<string,ProductPhotoView>;
type LoadState='idle'|'loading'|'ok'|'error';
type Cached={version:string;src:string};
const empty:ProductPhotoMap=new Map();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Only existing priced rows are joined by exact kit. From there UUID & version only.
// Each mounted screen owns its cache: no global/persistent cache or cross-screen reuse.
export function useEquipmentProductPhotos(kits:readonly {kit:string}[]|null){
  const [entries,setEntries]=useState<ProductPhotoMap>(empty);
  const [listState,setListState]=useState<LoadState>('idle');
  const [listFor,setListFor]=useState<readonly {kit:string}[]|null>(null);
  const [photoState,setPhotoState]=useState<LoadState>('idle');
  const [reload,setReload]=useState(0);
  const cache=useRef(new Map<string,Cached>()), generation=useRef(0);
  useEffect(()=>{
    const gen=++generation.current,current=()=>generation.current===gen;
    if(!kits){cache.current.clear();setEntries(empty);setListFor(null);setListState('idle');setPhotoState('idle');return;}
    setListState('loading');setPhotoState('loading');
    const names=new Set(kits.map(k=>k.kit));
    async function load(allowRetry:boolean):Promise<void>{
      try{
        const res=await supabase.rpc('eq_product_list');
        if(!current())return;
        if(res.error||!Array.isArray(res.data))throw Error('list');
        const rows=(res.data as Product[]).filter(p=>typeof p.kit==='string'&&names.has(p.kit)&&typeof p.product_id==='string'&&uuid.test(p.product_id)&&(p.photo_version===null||typeof p.photo_version==='string'));
        const byKit=new Map<string,ProductPhotoView>(),byId=new Map<string,Product>();
        for(const p of rows){
          if(byKit.has(p.kit)||byId.has(p.product_id))throw Error('list');
          byId.set(p.product_id,p);
          const cached=cache.current.get(p.product_id);
          byKit.set(p.kit,{...p,src:p.photo_version&&cached?.version===p.photo_version?cached.src:undefined});
        }
        for(const [id,c] of cache.current)if(byId.get(id)?.photo_version!==c.version)cache.current.delete(id);
        setEntries(new Map(byKit));setListFor(kits);setListState('ok');
        const pending=rows.filter(p=>p.photo_version&&!byKit.get(p.kit)?.src);
        let mismatch=false,failure=false;
        for(let i=0;i<pending.length;i+=12){
          const chunk=pending.slice(i,i+12);
          try{
            const got=await supabase.rpc('eq_product_photos_get',{p_products:chunk.map(p=>p.product_id)});
            if(!current())return;
            if(got.error||!Array.isArray(got.data)){failure=true;continue;}
            const returned=new Map((got.data as Photo[]).map(p=>[p.product_id,p]));
            for(const p of chunk){
              const row=returned.get(p.product_id);
              if(!row||row.photo_version!==p.photo_version){mismatch=true;continue;}
              if(typeof row.photo!=='string'||!row.photo){failure=true;continue;}
              const src='data:image/jpeg;base64,'+row.photo;
              cache.current.set(p.product_id,{version:row.photo_version,src});byKit.set(p.kit,{...p,src});
            }
          }catch{if(!current())return;failure=true;}
        }
        if(!current())return;
        if(mismatch&&allowRetry){setListState('loading');setPhotoState('loading');return void await load(false);}
        setEntries(new Map(byKit));setPhotoState(failure||mismatch?'error':'ok');
      }catch{if(current()){setEntries(empty);setListFor(kits);setListState('error');setPhotoState('error');cache.current.clear();}}
    }
    void load(true);return()=>{if(current())generation.current++;};
  },[kits,reload]);
  function refresh(){setListState('loading');setPhotoState('loading');setReload(n=>n+1);}
  function refreshProduct(id:string){cache.current.delete(id);refresh();}
  // A price-list commit may render before this effect starts. Do not label
  // metadata from its previous snapshot as the current list.
  const currentListState:LoadState=!kits?'idle':listFor===kits?listState:'loading';
  const currentPhotoState:LoadState=!kits?'idle':listFor===kits?photoState:'loading';
  return {entries,listState:currentListState,photoState:currentPhotoState,refresh,refreshProduct};
}
