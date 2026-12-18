import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ADMIN_CHAT, BRANCHES, CAMP, CLUB_CHANNEL } from '../lib/clubInfo';
import { usePhoto } from '../lib/photos';
import { ListRow } from '../ui/components';
import { Art, COVER_COLORS, CoverTile, type CoverId } from '../ui/Cover';
import type { ArticleSection } from '../lib/articles';
import { tr } from '../i18n';

export type GuestSection = 'branches' | 'champ' | 'individual' | 'gk' | 'camp';
export type TrialsState = 'unknown' | 'none' | 'some' | 'error';

// Фото считается рабочим, пока оно не сообщило об ошибке: тогда блок показывает штатную цветную обложку (#1258)
function useImageOk(url?: string): boolean {
  const [bad, setBad] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    const img = new Image();
    img.onerror = () => { if (live) setBad(url); };
    img.src = url;
    return () => { live = false; };
  }, [url]);
  return Boolean(url) && bad !== url;
}

function coverStyle(id: CoverId, photo: string | undefined, ok: boolean, overlay: string, pos: string): CSSProperties {
  if (photo && ok) return { background: `${overlay}, url(${photo}) ${pos}/cover no-repeat` };
  const [a, b] = COVER_COLORS[id];
  return { background: `linear-gradient(145deg, ${a}, ${b})` };
}

/** Лента с прокруткой свайпом, стрелками и клавишами ←/→. Пустая лента не показывается, при одном элементе стрелок нет. */
export function Rail({ title, items }: { title: string; items: ReactNode[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const uid = title.replace(/\s+/g, '-');
  if (items.length === 0) return null;
  const step = (dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const w = (el.firstElementChild as HTMLElement | null)?.offsetWidth || el.clientWidth;
    el.scrollBy?.({ left: dir * (w + 10), behavior: 'smooth' });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      step(e.key === 'ArrowRight' ? 1 : -1);
    }
  };
  return (
    <section aria-labelledby={`gv-${uid}`}>
      <div className="gv-head">
        <h2 id={`gv-${uid}`}>{title}</h2>
        {items.length > 1 && (
          <div>
            <button type="button" className="gv-step" aria-label={tr('Назад')} onClick={() => step(-1)}>‹</button>
            {' '}
            <button type="button" className="gv-step" aria-label={tr('Вперед')} onClick={() => step(1)}>›</button>
          </div>
        )}
      </div>
      <div className="gv-rail" ref={ref} tabIndex={0} role="group" aria-label={title} onKeyDown={onKey}>{items}</div>
    </section>
  );
}

function Spot({ id, photoKey, title, sub, onClick }: { id: CoverId; photoKey: string; title: string; sub: string; onClick: () => void }) {
  const photo = usePhoto(photoKey);
  const ok = useImageOk(photo);
  return (
    <button type="button" className="gv-spot" onClick={onClick} style={coverStyle(id, photo, ok, 'linear-gradient(0deg,#0c1939eb,transparent 92%)', 'center 34%')}>
      {!(photo && ok) && <span className="gv-art" aria-hidden="true"><Art id={id} size={84} /></span>}
      <span className="gv-spot-txt"><b>{title}</b><small>{sub}</small></span>
    </button>
  );
}

function Topic({ id, photoKey, title, sub, onClick }: { id: CoverId; photoKey: string; title: string; sub: string; onClick: () => void }) {
  const photo = usePhoto(photoKey);
  const ok = useImageOk(photo);
  const [a, b] = COVER_COLORS[id];
  return (
    <button type="button" className="gv-topic" onClick={onClick}>
      {photo && ok
        ? <img src={photo} alt="" loading="lazy" />
        : <span className="gv-topic-ph" aria-hidden="true" style={{ background: `linear-gradient(145deg, ${a}, ${b})` }}><Art id={id} size={44} /></span>}
      <span className="gv-topic-txt"><b>{title}</b><small>{sub}</small></span>
    </button>
  );
}

function Hero({ onTrial }: { onTrial: () => void }) {
  const photo = usePhoto('camp-team');
  const ok = useImageOk(photo);
  return (
    <section className="gv-hero" aria-label={tr('Первая тренировка')} style={coverStyle('camp', photo, ok, 'linear-gradient(90deg,#142546ed,#13294d88 52%,transparent 92%), linear-gradient(0deg,#11203ac2,transparent 80%)', 'center 38%')}>
      <strong>{tr('Первая тренировка')}</strong>
      <button type="button" className="ks-btn" onClick={onTrial}>{tr('Записаться на пробную')}</button>
    </section>
  );
}

// Гостевая главная «О клубе» (V3, #1258): запись, филиалы, дополнительные тренировки, ленты и «Жизнь клуба».
// Материалы здесь только ссылки на разделы: ошибка их загрузки не может заблокировать запись, контакты и карты.
export default function GuestHome({ trials, onTrial, onChangeRole, onInbox, onRetry, onOpen, onMaterials }: {
  trials: TrialsState; onTrial: () => void; onChangeRole?: () => void; onInbox: () => void; onRetry: () => void;
  onOpen: (id: GuestSection) => void; onMaterials: (s: ArticleSection) => void;
}) {
  const coaches = [
    { id: 'individual' as const, name: tr('Индивидуальные') },
    { id: 'gk' as const, name: tr('Вратарские') },
  ];
  return (
    <div className="gv">
      <div className="gv-brand">
        <img src="/icon-192.png" alt="KICKSAPP" width={54} height={54} />
        <div>
          <h1>FC KickStart Tbilisi</h1>
          <small>{tr('Детская футбольная школа')}</small>
        </div>
      </div>
      <div className="gv-layout">
        <div>
          <Hero onTrial={onTrial} />
          <div className="gv-lineup">
            <a href={ADMIN_CHAT} target="_blank" rel="noreferrer">{tr('Написать администратору')}</a>
            {onChangeRole && <button type="button" onClick={onChangeRole}>{tr('Выбрать роль')}<span aria-hidden="true"> ›</span></button>}
            {trials === 'some' && <button type="button" onClick={onInbox}>{tr('Мои заявки')}<span aria-hidden="true"> ›</span></button>}
          </div>
          {trials === 'error' && <p className="muted gv-note">{tr('Не удалось проверить ваши заявки')} <button type="button" className="link-btn" onClick={onRetry}>{tr('Повторить')}</button></p>}
          <div className="gv-head">
            <h2>{tr('Филиалы')}</h2>
            <button type="button" onClick={() => onOpen('branches')}>{tr('Все филиалы')}<span aria-hidden="true"> ›</span></button>
          </div>
          <div className="gv-places">
            {BRANCHES.map(b => <a key={b.name} href={b.map} target="_blank" rel="noreferrer" aria-label={`${b.name}: ${tr('Открыть на карте')}`}>{b.name}<span aria-hidden="true"> ›</span></a>)}
          </div>
          <div className="gv-head"><h2>{tr('Дополнительные тренировки')}</h2></div>
          <div className="gv-pair">
            <CoverTile id="individual" title={tr('Индивидуальные')} sub={tr('До 3 игроков на тренера')} onClick={() => onOpen('individual')} />
            <CoverTile id="gk" title={tr('Вратарские')} sub={tr('Техника и реакция')} onClick={() => onOpen('gk')} />
          </div>
          <Rail
            title={tr('Тренеры')}
            items={coaches.map(c => (
              <a key={c.id} className="gv-entry" href={ADMIN_CHAT} target="_blank" rel="noreferrer">
                <Art id={c.id} size={34} />
                <span><b>{c.name}</b><small>{tr('Узнать, кто ведет')}<span aria-hidden="true"> ›</span></small></span>
              </a>
            ))}
          />
        </div>
        <div>
          <Rail
            title={tr('Сейчас в клубе')}
            items={[
              <Spot key="camp" id="camp" photoKey="camp-hero" title={CAMP.title} sub={CAMP.short} onClick={() => onOpen('camp')} />,
              <Spot key="champ" id="champ" photoKey="camp-field" title={tr('Чемпионаты')} sub={tr('Сезон 2026/27')} onClick={() => onOpen('champ')} />,
            ]}
          />
          <div className="gv-head">
            <h2>{tr('Жизнь клуба')}</h2>
            <button type="button" onClick={() => onMaterials('news')}>{tr('Все новости')}<span aria-hidden="true"> ›</span></button>
          </div>
          <Topic id="camp" photoKey="camp-snow" title={tr('Зимние сборы')} sub={tr('Программа и условия участия')} onClick={() => onOpen('camp')} />
          <Topic id="champ" photoKey="camp-field" title={tr('Где играют наши команды')} sub={tr('Чемпионаты сезона 2026/27')} onClick={() => onOpen('champ')} />
          <ListRow title={tr('Турниры и матчи')} onClick={() => onMaterials('tournaments')} />
          <ListRow title={tr('Материалы клуба')} onClick={() => onMaterials('article')} />
          <a className="ks-row" href={CLUB_CHANNEL} target="_blank" rel="noreferrer">
            <span className="ks-row-main"><span className="ks-row-title">{tr('Наш канал')}</span></span>
            <span className="ks-row-end"><span className="ks-chev" aria-hidden="true" /></span>
          </a>
        </div>
      </div>
    </div>
  );
}
