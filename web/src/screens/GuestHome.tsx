import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { CAMP } from '../lib/clubInfo';
import { botLink, useClub, useClubContent, useClubProfile } from '../lib/clubProfile';
import { ClubLink } from '../ui/ClubLinks';
import { supabase } from '../lib/supabase';
import { allowedAudiences, articleDate, articleExcerpt, safeHttpUrl } from '../lib/articles';
import { usePhoto, usePhotoOverride } from '../lib/photos';
import { tbilisiToday } from '../lib/campAttention';
import { inTelegram, tgApp } from '../lib/telegram';
import { ListRow } from '../ui/components';
import { clubPaint, clubTheme } from '../ui/clubTheme';
import { useClubColor } from '../ui/telegram-theme';
import { Art, COVER_COLORS, CoverTile, type CoverId } from '../ui/Cover';
import type { ArticleSection } from '../lib/articles';
import { tr } from '../i18n';
import { loadMyChildren } from '../lib/myChildren';

export type GuestSection = 'branches' | 'champ' | 'individual' | 'gk' | 'camp' | 'equipment';
export type HomeVariant = 'guest' | 'parent' | 'child';
type NewsItem = { id: string; title: string; body: string; link_url: string | null; published_at: string | null; updated_at: string };

// Пост канала: ссылка вида t.me/<канал>/<номер>. Такую новость карточка открывает сразу в Telegram, остальные ведут в статью.
export function telegramPostUrl(raw: string | null | undefined): string | null {
  const url = safeHttpUrl(raw);
  if (!url) return null;
  const u = new URL(url);
  return u.protocol === 'https:' && (u.hostname === 't.me' || u.hostname === 'telegram.me') ? url : null;
}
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

/** Обложка главного блока: у клуба со своим цветом затемнение, фон без фото и надпись на белой кнопке его тона; иначе прежние синие. */
function heroStyle(color: string | null, photo: string | undefined, ok: boolean): CSSProperties {
  const paint = clubPaint(color);
  const overlay = `linear-gradient(90deg,${paint('#142546ed')},${paint('#13294d88')} 52%,transparent 92%), linear-gradient(0deg,${paint('#11203ac2')},transparent 80%)`;
  const style = coverStyle('camp', photo, ok, overlay, 'center 38%');
  if (!color) return style;
  if (!(photo && ok)) style.background = `linear-gradient(145deg, ${paint('#34457a')}, ${paint('#141c33')})`;
  return { ...style, '--gv-ink': clubTheme(color, 'light').primary } as CSSProperties;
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
  const paint = clubPaint(useClubColor());
  return (
    <button type="button" className="gv-spot" onClick={onClick} style={coverStyle(id, photo, ok, `linear-gradient(0deg,${paint('#0c1939eb')},transparent 92%)`, 'center 34%')}>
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
  const color = useClubColor();
  return (
    <section className="gv-hero" style={heroStyle(color, photo, ok)}>
      <strong>{tr('Первая тренировка')}</strong>
      <button type="button" className="ks-btn" onClick={onTrial}>{tr('Записаться на пробную')}</button>
    </section>
  );
}

// Главный блок родителя (Р-5–Р-8): пока запись на сбор открыта, «Зимние сборы»; потом «Приведите друга».
// Запись открыта: есть действующий сбор, срок полной оплаты (без него дата начала) не прошел по часам клуба.
// Бот и название клуба из паспорта (#1236, Д7); без бота приглашения нет: чужой бот не подставляется.
export const inviteUrl = (bot: string | null | undefined, title?: string | null): string | null => {
  const app = botLink(bot);
  return app ? `https://t.me/share/url?url=${encodeURIComponent(app)}&text=${encodeURIComponent(title
    ? tr('Детская футбольная школа {club}: запишитесь на пробную тренировку в приложении клуба', { club: title })
    : tr('Детская футбольная школа: запишитесь на пробную тренировку в приложении клуба'))}` : null;
};
function inviteFriend(url: string) {
  // SDK только внутри Mini App: в обычном браузере скрипт тоже загружен, но initData пустой (R-7, #1293)
  const app = inTelegram() ? tgApp() : null;
  if (typeof app?.openTelegramLink === 'function') app.openTelegramLink(url);
  else window.open(url, '_blank', 'noopener');
}
type CampRow = { active: boolean; starts_on: string; full_payment_deadline: string | null };
function ParentHero({ onCamp }: { onCamp: () => void }) {
  const club = useClub();
  const own = useClubContent() === 'own';
  const [campOpen, setCampOpen] = useState<boolean | null>(null);
  // Есть ли кого записать на сбор (#1295): только активный ребенок (как в «Сборах»). Ошибка загрузки не прячет кнопку.
  const [canRegister, setCanRegister] = useState<boolean | null>(null);
  const campPhoto = usePhoto('camp-hero');
  const teamPhoto = usePhoto('camp-team');
  const camp = campOpen === true && canRegister === true;
  const photo = camp ? campPhoto : teamPhoto;
  const ok = useImageOk(photo);
  const color = useClubColor();
  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await supabase.from('camps').select('active, starts_on, full_payment_deadline').eq('active', true).limit(20);
      const today = tbilisiToday();
      if (live) setCampOpen(!r.error && ((r.data ?? []) as CampRow[]).some(c => c.active && (c.full_payment_deadline ?? c.starts_on) >= today));
    })().catch(() => { if (live) setCampOpen(false); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let live = true;
    void loadMyChildren().then(r => {
      if (live) setCanRegister(r.error ? true : (r.kids ?? []).some(k => !k.status || k.status === 'active'));
    });
    return () => { live = false; };
  }, []);
  const invite = inviteUrl(club?.botUsername, club?.title);
  if (campOpen === null || (campOpen && canRegister === null)) return <div className="gv-hero gv-skel" aria-hidden="true" />;
  return (
    <section className="gv-hero" style={heroStyle(color, photo, ok)}>
      <strong>{camp ? own ? tr('Зимние сборы') : tr('Сборы') : tr('Приведите друга')}</strong>
      <small className="gv-hero-sub">{camp ? own ? CAMP.short : tr('Запись открыта') : tr('Запись на пробную в приложении клуба')}</small>
      {camp
        ? <button type="button" className="ks-btn" onClick={onCamp}>{tr('Записать ребенка')}</button>
        : invite && <button type="button" className="ks-btn" onClick={() => inviteFriend(invite)}>{tr('Пригласить на пробную')}</button>}
    </section>
  );
}

// Два последних опубликованных материала из раздела «Новости»: настоящие данные клуба, без вымышленных карточек.
// Пока идет загрузка, место занято заглушкой; пусто или ошибка: блока нет («Все новости» откроет список со своим «Повторить»).
function LifeNews({ audience, onOpen }: { audience: 'guest' | 'parent'; onOpen: (id: string) => void }) {
  const [items, setItems] = useState<NewsItem[] | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await supabase
        .from('club_articles')
        .select('id,title,body,link_url,published_at,updated_at')
        .eq('status', 'published')
        .eq('section', 'news')
        .in('audience', allowedAudiences(audience))
        .order('sort_order')
        .order('published_at', { ascending: false })
        .limit(2);
      if (live) setItems(r.error ? [] : ((r.data ?? []) as NewsItem[]));
    })().catch(() => { if (live) setItems([]); });
    return () => { live = false; };
  }, [audience]);
  if (items === null) return <><div className="gv-topic gv-skel" aria-hidden="true" /><div className="gv-topic gv-skel" aria-hidden="true" /></>;
  const [a, b] = COVER_COLORS.channel;
  return (
    <>
      {items.map(n => {
        const post = telegramPostUrl(n.link_url);
        const inner = (
          <>
            <span className="gv-topic-ph" aria-hidden="true" style={{ background: `linear-gradient(145deg, ${a}, ${b})` }}><Art id="channel" size={40} /></span>
            <span className="gv-topic-txt"><b>{n.title}</b><small>{articleDate(n.published_at ?? n.updated_at)} · {articleExcerpt(n.body, 60)}</small></span>
          </>
        );
        return post
          ? <a key={n.id} className="gv-topic" href={post} target="_blank" rel="noreferrer">{inner}</a>
          : <button key={n.id} type="button" className="gv-topic" onClick={() => onOpen(n.id)}>{inner}</button>;
      })}
    </>
  );
}

// Главная «О клубе» в стиле V3 (#1258). Гость: запись на пробную и выбор роли. Родитель и ребенок: тот же вид без записи на пробную;
// у родителя нет материалов клуба (они в профиле), у ребенка нет чата администратора. Материалы только ссылки на разделы:
// ошибка их загрузки не блокирует запись, контакты и карты.
export default function GuestHome({ variant = 'guest', cabinet = false, trials, onTrial, onChangeRole, onInbox, onRetry, campApps = 'none', onCampApps, onCampAppsRetry, onOpen, onRemote, onMaterials, onArticle }: {
  variant?: HomeVariant; cabinet?: boolean; trials: TrialsState; onTrial: () => void; onChangeRole?: () => void; onInbox: () => void; onRetry: () => void;
  campApps?: 'none' | 'some' | 'error'; onCampApps?: () => void; onCampAppsRetry?: () => void;
  onOpen: (id: GuestSection) => void; onRemote?: () => void; onMaterials: (s: ArticleSection) => void; onArticle: (id: string) => void;
}) {
  const guest = variant === 'guest';
  const withAdmin = variant !== 'child';
  // Паспорт клуба (#1236, Э3–Э5): название, чат администратора, канал и филиалы. Пока грузится, место заголовка занято.
  const profile = useClubProfile();
  const club = profile.status === 'ready' ? profile.profile : null;
  // Эмблема (Б10): замена из «Фото клуба», иначе из паспорта, иначе первая буква названия; без паспорта ничего от Kickstart.
  const logoOverride = usePhotoOverride('club-logo');
  const logo = logoOverride ?? club?.logoUrl ?? null;
  const withMaterials = !cabinet;
  // Тренировки, экипировка, сбор и чемпионаты описаны в коде для Kickstart (#1236 Т3): у другого клуба этих блоков нет;
  // пока паспорт грузится, их место занято заглушкой.
  const content = useClubContent();
  const own = content === 'own';
  const pending = profile.status === 'loading';
  const coaches = [
    { id: 'individual' as const, name: tr('Индивидуальные') },
    { id: 'gk' as const, name: tr('Вратарские') },
  ];
  return (
    <div className="gv">
      <div className="gv-brand">
        {logo
          ? <img src={logo} alt="" width={54} height={54} />
          : <span className="gv-logo-ph" aria-hidden="true">{club?.title.charAt(0) ?? ''}</span>}
        <div>
          <h1 aria-hidden={club ? undefined : true}>{club?.title ?? '\u00a0'}</h1>
          <small>{tr('Детская футбольная школа')}</small>
        </div>
      </div>
      <div className="gv-layout">
        <div>
          {guest && <Hero onTrial={onTrial} />}
          {variant === 'parent' && <ParentHero onCamp={() => onOpen('camp')} />}
          <div className="gv-lineup">
            {withAdmin && <ClubLink kind="adminChat">{tr('Написать администратору')}</ClubLink>}
            {onChangeRole && <button type="button" onClick={onChangeRole}>{guest ? tr('Выбрать роль') : tr('Сменить роль')}<span aria-hidden="true"> ›</span></button>}
            {trials === 'some' && <button type="button" onClick={onInbox}>{tr('Мои заявки')}<span aria-hidden="true"> ›</span></button>}
            {campApps === 'some' && <button type="button" onClick={onCampApps}>{tr('Заявки на сборы')}<span aria-hidden="true"> ›</span></button>}
            {profile.status === 'error' && <span className="gv-note">{tr('Не удалось загрузить контакты клуба')} <button type="button" onClick={profile.retry}>{tr('Повторить')}</button></span>}
            {campApps === 'error' && <span className="gv-note">{tr('Не удалось проверить заявки на сборы')} <button type="button" onClick={onCampAppsRetry}>{tr('Повторить')}</button></span>}
            {trials === 'error' && <span className="gv-note">{tr('Не удалось проверить ваши заявки')} <button type="button" onClick={onRetry}>{tr('Повторить')}</button></span>}
          </div>
          {/* Нет филиалов в паспорте (#1236 Э4): блока нет; пока паспорт грузится, место занято */}
          {(profile.status === 'loading' || !!club?.branches.length) && (
            <>
              <div className="gv-head">
                <h2>{tr('Филиалы')}</h2>
                <button type="button" onClick={() => onOpen('branches')}>{tr('Все филиалы')}<span aria-hidden="true"> ›</span></button>
              </div>
              <div className="gv-places">
                {club?.branches.map(b => b.map
                  ? <a key={b.name} href={b.map} target="_blank" rel="noreferrer" aria-label={`${b.name}: ${tr('Открыть на карте')}`}>{b.name}<span aria-hidden="true"> ›</span></a>
                  : <span key={b.name}>{b.name}</span>)}
              </div>
            </>
          )}
          {pending && <div className="gv-topic gv-skel" aria-hidden="true" />}
          {own && <div className="gv-head"><h2>{tr('Дополнительные тренировки')}</h2></div>}
          {own && <div className="gv-pair">
            <CoverTile id="individual" title={tr('Индивидуальные')} sub={tr('До 3 игроков на тренера')} onClick={() => onOpen('individual')} />
            <CoverTile id="gk" title={tr('Вратарские')} sub={tr('Техника и реакция')} onClick={() => onOpen('gk')} />
          </div>}
          {onRemote && <ListRow title={tr('Тренер онлайн')} sub={[tr('Задания на дом и ответ тренера на видео')]} onClick={onRemote} />}
          {own && withAdmin && club?.adminChatUrl && (
            <Rail
              title={tr('Тренеры')}
              items={coaches.map(c => (
                <a key={c.id} className="gv-entry" href={club.adminChatUrl!} target="_blank" rel="noreferrer">
                  <Art id={c.id} size={34} />
                  <span><b>{c.name}</b><small>{tr('Узнать, кто ведет')}<span aria-hidden="true"> ›</span></small></span>
                </a>
              ))}
            />
          )}
          {own && !guest && (
            <>
              <div className="gv-head"><h2>{tr('Экипировка')}</h2></div>
              <div className="gv-one"><CoverTile id="equipment" title={tr('Экипировка')} sub={tr('Каталог с фото')} onClick={() => onOpen('equipment')} /></div>
            </>
          )}
        </div>
        <div>
          {pending && <div className="gv-topic gv-skel" aria-hidden="true" />}
          {own && <Rail
            title={tr('Сейчас в клубе')}
            items={[
              <Spot key="camp" id="camp" photoKey="camp-hero" title={CAMP.title} sub={CAMP.short} onClick={() => onOpen('camp')} />,
              <Spot key="champ" id="champ" photoKey="camp-field" title={tr('Чемпионаты')} sub={tr('Сезон 2026/27')} onClick={() => onOpen('champ')} />,
            ]}
          />}
          <div className="gv-head">
            <h2>{tr('Жизнь клуба')}</h2>
            {withMaterials && <button type="button" onClick={() => onMaterials('news')}>{tr('Все новости')}<span aria-hidden="true"> ›</span></button>}
          </div>
          {withMaterials && <LifeNews audience={variant === 'parent' ? 'parent' : 'guest'} onOpen={onArticle} />}
          {withMaterials && <ListRow title={tr('Турниры и матчи')} onClick={() => onMaterials('tournaments')} />}
          {withMaterials && <ListRow title={tr('Материалы клуба')} onClick={() => onMaterials('article')} />}
          <ClubLink kind="channel" className="ks-row">
            <span className="ks-row-main"><span className="ks-row-title">{tr('Наш канал')}</span></span>
            <span className="ks-row-end"><span className="ks-chev" aria-hidden="true" /></span>
          </ClubLink>
        </div>
      </div>
    </div>
  );
}
