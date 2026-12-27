import { useEffect, useId, useState } from 'react';
import { cardModel, loadCardOpts, type CardInput } from '../lib/playerCard';
import { useCardBrand } from '../lib/cardBrand';
import { clubDay } from '../lib/clubTime';
import { useClubColor } from '../ui/telegram-theme';
import { clubPaint } from '../ui/clubTheme';
import { tr } from '../i18n';
import type { HomeCardData } from '../lib/homeCards';
import { AttendanceSeriesSkeleton } from './AttendanceSeriesCard';
import './HomePlayerHero.css';

type Props = { playerId: string; name: string; group: string | null; data?: HomeCardData; onCard: () => void; onProfile: () => void };

// The wide adaptation uses the same card model, actual brand/mark, club paint,
// spotlights, diagonal stripes and silhouette as the portrait renderer. Its
// accessible text is kept in the DOM for long names and zoom. No generated
// image replaces or changes the existing downloadable portrait.
function HeroArt({ paint, showSilhouette, dynamic }: { paint: (x: string) => string; showSilhouette: boolean; dynamic: boolean }) {
  const id = useId().replace(/:/g, '');
  return <svg className="ks-home-hero-art" viewBox="0 0 1080 610" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id={id+'bg'} x1="0%" x2="40%" y1="0%" y2="100%">
        <stop offset="0%" stopColor={paint('#12306a')}/><stop offset="55%" stopColor={paint('#0a1d46')}/><stop offset="100%" stopColor={paint('#050f2a')}/>
      </linearGradient>
      <radialGradient id={id+'a'} cx="80%" cy="16%" r="65%"><stop stopColor={paint('#78afff')} stopOpacity=".55"/><stop offset="1" stopColor={paint('#78afff')} stopOpacity="0"/></radialGradient>
      <radialGradient id={id+'b'} cx="15%" cy="40%" r="45%"><stop stopColor={paint('#78afff')} stopOpacity=".35"/><stop offset="1" stopColor={paint('#78afff')} stopOpacity="0"/></radialGradient>
      <linearGradient id={id+'shade'} x1="0%" x2="0%" y1="35%" y2="100%"><stop stopColor={paint('#040c22')} stopOpacity="0"/><stop offset=".65" stopColor={paint('#040c22')} stopOpacity=".82"/><stop offset="1" stopColor={paint('#040c22')} stopOpacity=".97"/></linearGradient>
    </defs>
    <path d="M0 0H1080V610H0Z" fill={'url(#'+id+'bg)'}/><path d="M0 0H1080V610H0Z" fill={'url(#'+id+'a)'}/><path d="M0 0H1080V610H0Z" fill={'url(#'+id+'b)'}/>
    {showSilhouette && <g fill={paint('#08163a')} opacity=".85"><circle cx="827" cy="265" r="117"/><ellipse cx="827" cy="592" rx="246" ry="258"/></g>}
    {[[-100,420,.07],[180,330,.05],[560,260,.06],[820,520,.04]].map(([x,w,op])=><path key={x} d={`M ${x+420} 0 H ${x+420+w} L ${x-700+w} 610 H ${x-700} Z`} fill={paint('#78aaff')} opacity={op * (dynamic ? 2.2 : 1)}/>)}
    <path d="M0 0H1080V610H0Z" fill={'url(#'+id+'shade)'}/>
  </svg>;
}
// A real card is never shown with a temporary name or missing jersey number.
function HeroSkeletonShapes() {
  return <>
    <span className="ks-home-hero-placeholder brand" aria-hidden="true" />
    <span className="ks-home-hero-placeholder name" aria-hidden="true" />
    <span className="ks-home-hero-placeholder facts" aria-hidden="true" />
    <span className="ks-home-hero-placeholder portrait" aria-hidden="true" />
    <span className="ks-home-hero-placeholder footer" aria-hidden="true" />
  </>;
}
export function HomePlayerHeroSkeleton() {
  return <div className="ks-home-hero ks-home-hero-skeleton" role="status" aria-label={tr('Загрузка')}><HeroSkeletonShapes/></div>;
}

export function FamilyHomeSkeleton({ title }: { title: string }) {
  return <main className="page" aria-busy="true">
    <h1 className="family-home-heading" aria-hidden="true">{title}</h1>
    <div className="ks-home-hero-stack">
      <HomePlayerHeroSkeleton />
      <div className="ks-card" aria-hidden="true">
        <div className="ks-home-stat-skeleton"><i/><i/></div>
        <section className="ks-series-section ks-series-first-skeleton"><AttendanceSeriesSkeleton/></section>
      </div>
    </div>
  </main>;
}

export default function HomePlayerHero({ playerId, name, group, data, onCard, onProfile }: Props) {
  const brand = useCardBrand();
  const color = useClubColor();
  const paint = clubPaint(color);
  const opts = loadCardOpts(playerId);
  const fallback: CardInput = { fullName: name, firstName: null, lastName: null, birthDate: null, groupName: group,
    position: null, jerseyNumber: null, jerseyTeam: null, jerseySeasonStart: null };
  const m = cardModel(data?.input ?? fallback, opts, clubDay());
  // Preserve the names/group from the existing linked-player projection if
  // optional detail is unavailable. Visibility switches still apply.
  const displayName = m.last ? `${m.first} ${m.last}` : name;
  const displayedGroup = opts.group ? m.group || group : null;
  const descId = useId();
  const cut = Boolean(opts.photo && data?.photo && data.cut);
  const photo = cut ? data!.cut! : opts.photo && data?.photo ? `data:image/jpeg;base64,${data.photo}` : null;
  const [badPhoto, setBadPhoto] = useState<string | null>(null);
  const [loadedPhoto, setLoadedPhoto] = useState<string | null>(null);
  const canPhoto = Boolean(photo && badPhoto !== photo);
  const showPhoto = canPhoto && loadedPhoto === photo;
  const decoding = canPhoto && !showPhoto;
  // Loading an actual image also takes time after the RPC returns. The image
  // stays mounted invisibly until decoded, then the complete card is revealed.
  useEffect(() => {
    if (!decoding) return;
    const timer = setTimeout(() => setBadPhoto(photo), 1500);
    return () => clearTimeout(timer);
  }, [decoding, photo]);
  const [brandWaitExpired, setBrandWaitExpired] = useState(false);
  useEffect(() => {
    if (brand) { setBrandWaitExpired(false); return; }
    const timer = setTimeout(() => setBrandWaitExpired(true), 3000);
    return () => clearTimeout(timer);
  }, [brand]);
  // If the optional club passport never answers, show the linked player
  // without inventing a club name or preventing profile navigation.
  const pending = (!brand && !brandWaitExpired) || decoding;
  if (pending) return <div className="ks-home-hero ks-home-hero-skeleton" role="status" aria-label={tr('Загрузка')}>
    <HeroSkeletonShapes/>
    {canPhoto && <img className="ks-home-hero-photo" alt="" src={photo!} style={{ opacity: 0 }} onLoad={() => setLoadedPhoto(photo)} onError={() => setBadPhoto(photo)} />}
  </div>;
  return <div className="ks-home-hero"
    data-layout="wide" data-card-theme={m.theme} data-photo={showPhoto || undefined} data-cut={(showPhoto && cut) || undefined} style={{ borderColor: m.theme === 'premium' ? '#b8924c' : paint('#4f86f0'), backgroundColor: paint('#0a1d46') }}>
    <HeroArt paint={paint} showSilhouette={!showPhoto} dynamic={m.theme === 'dynamic'} />
    {canPhoto && <img className="ks-home-hero-photo" alt="" src={photo!} style={{ opacity: showPhoto ? 1 : 0 }} onLoad={() => setLoadedPhoto(photo)} onError={() => setBadPhoto(photo)} />}
    <span className="ks-home-hero-photo-shade" aria-hidden="true"/>
    <button className="ks-home-hero-main" type="button" onClick={onCard} aria-label={tr('Карточка игрока: {name}', { name })}>
      <span className="ks-home-hero-header">
        <span className="ks-home-hero-brand">{brand?.own && <img src="/card-mark-white.png" alt="" />}{brand?.name}</span>
        <span>{m.season}</span>
      </span>
      <span className="ks-home-hero-info">
        <span className="ks-home-hero-name" title={displayName}>{m.last ? <>{m.first}<br/>{m.last}</> : displayName}</span>
        {(displayedGroup || m.position) && <span className="ks-home-hero-facts" title={[displayedGroup, m.position].filter(Boolean).join(' · ')}>
          {displayedGroup && <span id={descId}>{displayedGroup}</span>}{displayedGroup && m.position && ' · '}{m.position && <span>{tr(m.position)}</span>}
        </span>}
        {m.year && <span className="ks-home-hero-year">{tr('{year} г.р.', { year: m.year })}</span>}
      </span>
      {m.number !== null && <span className="ks-home-hero-number">{m.number}</span>}
    </button>
    <span className="ks-home-hero-footer" aria-hidden="true">{brand?.footer}</span>
    <button className="ks-home-hero-profile" type="button" onClick={onProfile}
      aria-label={tr('Профиль игрока: {name}', { name })} aria-describedby={displayedGroup ? descId : undefined}>{tr('Профиль')} ›</button>
  </div>;
}
