import { toBase64, jpegWithoutMeta } from './photoPrepare';
export const PRODUCT_PHOTO_MAX_BYTES = 204800;
export const PRODUCT_PHOTO_EDGE = 800;
export type PreparedProductPhoto = { preview:string; base64:string };
export class ProductPhotoError extends Error {
  constructor(readonly kind:'type'|'open'|'size'){super(kind);}
}
type Source={width:number;height:number;draw(ctx:CanvasRenderingContext2D,w:number,h:number):void;close():void};
async function decode(file:File):Promise<Source>{
  if(typeof createImageBitmap==='function'){
    try{
      const b=await createImageBitmap(file,{imageOrientation:'from-image'});
      return {width:b.width,height:b.height,draw:(c,w,h)=>c.drawImage(b,0,0,w,h),close:()=>b.close()};
    }catch{/* Safari fallback */}
  }
  const url=URL.createObjectURL(file);
  try{
    const img=await new Promise<HTMLImageElement>((resolve,reject)=>{
      const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(new ProductPhotoError('open'));i.src=url;
    });
    return {width:img.naturalWidth,height:img.naturalHeight,draw:(c,w,h)=>c.drawImage(img,0,0,w,h),close:()=>URL.revokeObjectURL(url)};
  }catch{URL.revokeObjectURL(url);throw new ProductPhotoError('open');}
}
export function productPhotoDimensions(width:number,height:number){
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)throw new ProductPhotoError('open');
  const scale=Math.min(1,PRODUCT_PHOTO_EDGE/Math.max(width,height));
  return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
}
function asJpeg(canvas:HTMLCanvasElement,q:number):Promise<Blob>{
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob&&blob.type==='image/jpeg'?resolve(blob):reject(new ProductPhotoError('open')),'image/jpeg',q));
}
// Whole product image, not player crop. Browser orientation, preserved aspect.
export async function prepareEquipmentProductPhoto(file:File):Promise<PreparedProductPhoto>{
  if(!file.type.startsWith('image/'))throw new ProductPhotoError('type');
  const source=await decode(file);
  try{
    const {width,height}=productPhotoDimensions(source.width,source.height);
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d');if(!ctx)throw new ProductPhotoError('open');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);source.draw(ctx,width,height);
    for(const q of [0.9,0.75,0.6,0.45,0.3]){
      const jpeg=await jpegWithoutMeta(await asJpeg(canvas,q));
      if(jpeg.size>0&&jpeg.size<=PRODUCT_PHOTO_MAX_BYTES){const base64=await toBase64(jpeg);return {base64,preview:'data:image/jpeg;base64,'+base64};}
    }
    throw new ProductPhotoError('size');
  }finally{source.close();}
}
