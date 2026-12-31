import { useState } from 'react';
import { NavSvg } from '../ui/components';
import { defaultPhoto } from '../lib/photos';

// Use only bundled product assets for the confirmed Kickstart club. An imported/custom
// product or an unreadable photo keeps a neutral, fixed-size slot without a new request.
export default function OrderLinePhoto({ photoKey }: { photoKey?: string }) {
  const [failed, setFailed] = useState(false);
  return <span className="ks-shop-photo" aria-hidden="true">
    {photoKey && !failed ? <img src={defaultPhoto(photoKey)} alt="" width={56} height={56} loading="lazy" onError={() => setFailed(true)} />
      : <NavSvg icon="package" size={24} />}
  </span>;
}
