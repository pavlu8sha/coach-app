import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { Avatar } from './components';
import { PlayerAvatarPortrait } from './FamilyPlayerAvatar';

/** Per mounted Players screen. Work waiting for a slot can be removed before it
 * starts. Running reads keep their slot until they finish, even after a row leaves
 * the viewport, so fast scrolling and returning from a card don't pile up requests.
 */
export function createStaffPhotoQueue() {
  const pending = new Set<() => Promise<void>>();
  let running = 0;
  let observer: IntersectionObserver | undefined;
  const observers = new Map<Element, (visible: boolean) => void>();
  const drain = () => {
    while (running < 2 && pending.size) {
      const task = pending.values().next().value!;
      pending.delete(task);
      running++;
      void Promise.resolve().then(task).catch(() => { /* optional image */ }).finally(() => {
        running--;
        drain();
      });
    }
  };
  return {
    observe(node: Element, onVisible: (visible: boolean) => void) {
      if (typeof IntersectionObserver === 'undefined') return () => {};
      observer ??= new IntersectionObserver(entries => {
        for (const e of entries) observers.get(e.target)?.(e.isIntersecting && e.intersectionRatio > 0);
      });
      observers.set(node, onVisible);
      observer.observe(node);
      return () => {
        observers.delete(node);
        observer?.unobserve(node);
        if (!observers.size) {
          observer?.disconnect();
          observer = undefined;
        }
      };
    },
    schedule(task: () => Promise<void>) {
      pending.add(task);
      drain();
      return () => { pending.delete(task); };
    },
  };
}
type PhotoQueue = ReturnType<typeof createStaffPhotoQueue>;
const VIEW_DELAY_MS = 150;
const THUMB_SIZE = 80; // 2× the 40px existing avatar, RGB JPEG, square center crop

/** The existing RPC returns the original saved JPEG. Resize only in the browser
 * so the list retains small previews, not full photos or decoded large bitmaps.
 * No mask, storage changes or additional endpoint. */
export async function staffPhotoThumbnail(photo: string): Promise<string | null> {
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('image unavailable'));
      img.src = `data:image/jpeg;base64,${photo}`;
    });
    const size = Math.min(img.naturalWidth, img.naturalHeight);
    if (!size) return null;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = THUMB_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, (img.naturalWidth - size) / 2, (img.naturalHeight - size) / 2, size, size, 0, 0, THUMB_SIZE, THUMB_SIZE);
    return canvas.toDataURL('image/jpeg', 0.8);
  } catch { return null; } // leave initials
}

/** Avatar for rows already loaded by VerifiedPlayers. No work for hidden groups
 * or rows outside the viewport, even with hundreds of matching search results.
 * If IntersectionObserver is unavailable, stay with initials instead of bulk reads.
 */
export default function StaffPlayerAvatar({ playerId, name, queue, isActive }: {
  playerId: string; name: string; queue: PhotoQueue; isActive: () => boolean;
}) {
  const wrapper = useRef<HTMLSpanElement>(null);
  const [thumbnail, setThumbnail] = useState<{ id: string; src: string } | null>(null);
  useEffect(() => {
    setThumbnail(null);
    if (!wrapper.current || typeof IntersectionObserver === 'undefined') return;
    const node = wrapper.current;
    const group = node.closest('details');
    let live = true;
    let visible = false;
    let attempted = false;
    let generation = 0;
    let delay: ReturnType<typeof setTimeout> | undefined;
    let cancelPending: (() => void) | undefined;
    const stopWaiting = () => {
      clearTimeout(delay);
      delay = undefined;
      cancelPending?.();
      cancelPending = undefined;
    };
    const resetClosedGroup = () => {
      if (group?.open === false) {
        visible = false;
        generation++;
        attempted = false;
        stopWaiting();
        setThumbnail(null);
      }
    };
    group?.addEventListener('toggle', resetClosedGroup);
    const eligible = () => {
      if (!live || !visible || !isActive() || group?.open === false) return false;
      // A queued read may get a slot between a scroll and the next observer
      // notification. Recheck the viewport at the moment it actually starts.
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight
        && rect.right > 0 && rect.left < window.innerWidth;
    };
    const unobserve = queue.observe(node, next => {
      visible = next;
      if (!visible) {
        stopWaiting();
        resetClosedGroup();
        return;
      }
      if (attempted || delay !== undefined || cancelPending) return;
      delay = setTimeout(() => {
        delay = undefined;
        if (!eligible()) return;
        cancelPending = queue.schedule(async () => {
          cancelPending = undefined;
          if (!eligible() || attempted) return;
          attempted = true;
          const gen = generation;
          const current = () => live && generation === gen && isActive();
          try {
            const r = await supabase.rpc('player_photo_get', { p: playerId });
            if (!current() || r.error || typeof r.data?.photo !== 'string' || !r.data.photo) return;
            const src = await staffPhotoThumbnail(r.data.photo);
            if (current() && src) setThumbnail({ id: playerId, src });
          } catch { /* initials, never fail the list */ }
        });
      }, VIEW_DELAY_MS);
    });
    return () => {
      live = false;
      unobserve();
      group?.removeEventListener('toggle', resetClosedGroup);
      stopWaiting();
    };
  }, [playerId, queue, isActive]);
  const src = thumbnail?.id === playerId && isActive() ? thumbnail.src : null;
  return <span ref={wrapper} className="ks-family-avatar" aria-hidden="true">
    <Avatar name={name} />
    {src && <PlayerAvatarPortrait key={src} src={src} large={false} />}
  </span>;
}
