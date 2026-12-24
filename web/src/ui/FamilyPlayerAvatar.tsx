import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { Avatar } from './components';
import './FamilyPlayerAvatar.css';

/** Семейный аватар: тот же сохраненный JPEG, что и на личной карточке,
 * без чтения контура и без обработки изображения. Имя уже рядом с аватаром.
 * У каждой видимой строки/шапки свое чтение; между экранами фото не кешируется.
 */
export default function FamilyPlayerAvatar({ playerId, name, large = false, lazy = false }: {
  playerId: string | null; name: string; large?: boolean; lazy?: boolean;
}) {
  const wrapper = useRef<HTMLSpanElement>(null);
  const [photo, setPhoto] = useState<{ id: string; src: string } | null>(null);
  useEffect(() => {
    let active = true;
    let started = false;
    setPhoto(null);
    if (!playerId) return;
    let observer: IntersectionObserver | undefined;
    const read = async () => {
      if (!active || started) return;
      started = true;
      observer?.disconnect();
      try {
        const r = await supabase.rpc('player_photo_get', { p: playerId });
        if (active && !r.error && typeof r.data?.photo === 'string' && r.data.photo) {
          setPhoto({ id: playerId, src: `data:image/jpeg;base64,${r.data.photo}` });
        }
      } catch { /* optional picture: initials remain */ }
    };
    if (lazy && wrapper.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) void read();
      });
      observer.observe(wrapper.current);
    } else void read();
    return () => { active = false; observer?.disconnect(); };
  }, [playerId, lazy]);

  // A changed player never inherits the previous player's photo, even before effects run.
  const src = photo?.id === playerId ? photo.src : null;
  return <span className="ks-family-avatar" ref={wrapper} aria-hidden="true">
    <Avatar name={name} large={large} />
    {src && <PlayerAvatarPortrait key={src} src={src} large={large} />}
  </span>;
}

export function PlayerAvatarPortrait({ src, large }: { src: string; large: boolean }) {
  const [state, setState] = useState<'loading' | 'loaded' | 'error'>('loading');
  if (state === 'error') return null;
  return <img className={`ks-avatar${large ? ' lg' : ''} ks-avatar-photo ks-family-avatar-image`}
    alt="" src={src} decoding="async" data-ready={state === 'loaded'}
    onLoad={() => setState('loaded')} onError={() => setState('error')} />;
}
