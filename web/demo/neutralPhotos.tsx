import type { ReactNode } from 'react';
// An original neutral vector illustration, not a photo or club asset.
const shirt = (color: string) => 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#dce8f7" rx="12"/><path d="M38 25 47 20q13 18 26 0l9 5 23 19-12 17-13-9v47H40V52l-13 9-12-17z" fill="${color}" stroke="#31456b" stroke-width="2"/><path d="M47 22q13 18 26 0" fill="none" stroke="#fff" stroke-width="3"/><path d="M52 60h16" stroke="#fff" stroke-width="2"/></svg>`);
export const defaultPhoto = (k: string) => shirt(k === 'kit-game' ? '#315ca8' : '#4388b9');
export const usePhoto = () => undefined;
export const usePhotoOverride = () => undefined;
export function Photo({ alt, className }: { alt: string; className?: string }): ReactNode {
  return <img alt={alt} className={className} src={defaultPhoto('')} />;
}
