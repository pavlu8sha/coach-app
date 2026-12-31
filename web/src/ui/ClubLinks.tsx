import type { ReactNode } from 'react';
import { useClub, type ClubProfile } from '../lib/clubProfile';

// Ссылки из паспорта клуба (#1236, Э3–Э4): нет адреса в паспорте — ссылки нет.
type Kind = 'adminChat' | 'channel' | 'installment';
const URL_OF: Record<Kind, (p: ClubProfile) => string | null> = {
  adminChat: p => p.adminChatUrl,
  channel: p => p.channelUrl,
  installment: p => p.installmentChatUrl,
};

export function ClubLink({ kind, className, children, ariaLabel }: { kind: Kind; className?: string; children: ReactNode; ariaLabel?: string }) {
  const club = useClub();
  const href = club ? URL_OF[kind](club) : null;
  if (!href) return null;
  return <a className={className} href={href} target="_blank" rel="noreferrer" aria-label={ariaLabel}>{children}</a>;
}

/** Адрес из паспорта или null (для мест, где ссылка встроена в другую разметку). */
export function useClubUrl(kind: Kind): string | null {
  const club = useClub();
  return club ? URL_OF[kind](club) : null;
}
