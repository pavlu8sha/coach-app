import { TrialInbox } from './TrialJourney';
import { useEffect, useState, type ReactNode } from 'react';
import { useNav, useNavState, useSubEntry } from '../nav';
import ParentCamps from './ParentCamps';
import CampApplicationsMine from './CampApplicationsMine';
import { useCampApplications } from '../lib/campApplications';
import { CAMP, CHAMPIONSHIPS, GOALKEEPERS, INDIVIDUAL, PRODUCTS, SUIT_SIZES, type Product } from '../lib/clubInfo';
import { useClub, useClubContent } from '../lib/clubProfile';
import { currency } from '../lib/currency';
import { ClubLink, useClubUrl } from '../ui/ClubLinks';
import { Photo } from '../lib/photos';
import { equipmentPhotoKey } from '../lib/equipmentPhotoDefaults';
import { ONE_SIZE } from '../lib/equipmentSizes';
import { useOrderCatalog } from '../lib/useOrderCatalog';
import { Gallery, ZoomPhoto } from '../ui/Lightbox';
import { Art, CoverBanner, CoverTile, type CoverId } from '../ui/Cover';
import { ListRow, Pill, Segmented } from '../ui/components';
import { BackNav } from '../ui/nav';
import type { Role } from './RoleSelect';
import ClubArticles from './ClubArticles';
import { SECTION_HINT, type ArticleSection } from '../lib/articles';
import TrialForm from './TrialForm';
import GuestHome from './GuestHome';
import RemoteCoach, { useRemoteEntry } from './RemoteCoach';
import { tr } from '../i18n';
import { supabase } from '../lib/supabase';

type Id = Exclude<CoverId, 'channel'> | 'trial';

const Checks = ({ items, plain = false }: { items: string[]; plain?: boolean }) => (
  <ul className={`ks-checks${plain ? ' plain' : ''}`}>{items.map(x => <li key={x}>{x}</li>)}</ul>
);
const Price = ({ name, note, price }: { name: string; note?: string; price: string }) => (
  <div className="ks-price">
    <span className="nm">{name}{note && <span className="nt">{note}</span>}</span>
    <span className="pr">{price}</span>
  </div>
);
const Sign = ({ text = tr('Записаться') }: { text?: string }) => (
  <ClubLink kind="adminChat" className="ks-btn">{text}</ClubLink>
);
// Заказ экипировки: родителю в кабинете две кнопки (заказ в приложении и вопрос админу), остальным прежняя ссылка в чат (#652, этап 7в).
const OrderButtons = ({ onOrder }: { onOrder?: () => void }) => onOrder ? (
  <>
    <button type="button" className="ks-btn" onClick={onOrder}>{tr('Заказать в приложении')}</button>
    <ClubLink kind="adminChat" className="ks-btn secondary">{tr('Спросить админа')}</ClubLink>
  </>
) : <Sign text={tr('Заказать')} />;
// Родителю с привязанным ребенком запись доступна в приложении, чат админа не нужен.
const BookHint = () => <p className="ks-hint">{tr('Записаться на свободное место можно во вкладке «Расписание» → «Запись на занятия».')}</p>;
const Card = ({ title, children }: { title?: string; children: ReactNode }) => (
  <section className="ks-card">
    {title && <h2 className="ks-h">{title}</h2>}
    {children}
  </section>
);

// Каждый раздел — отдельный экран с обложкой; заголовки карточек остаются теми же, что и раньше.
function Branches() {
  const branches = useClub()?.branches ?? [];
  const own = useClubContent() === 'own';
  return (
    <>
      <CoverBanner id="branches" title={tr('Филиалы')} sub={own ? tr('Три филиала в Тбилиси') : tr('Адреса и карты')} />
      <section className="ks-card">
        <p className="ks-lead">{tr('Время тренировок смотрите во вкладке «Расписание».')}</p>
        {branches.map(b => b.map ? (
          <a key={b.name} className="ks-row" href={b.map} target="_blank" rel="noreferrer" aria-label={tr('Открыть на карте')}>
            <span className="ks-row-main">
              <span className="ks-row-title">{b.name}</span>
              <span className="ks-row-sub">{tr('Открыть на карте')}</span>
            </span>
            <span className="ks-row-end"><span className="ks-chev" aria-hidden="true" /></span>
          </a>
        ) : (
          <div key={b.name} className="ks-row"><span className="ks-row-main"><span className="ks-row-title">{b.name}</span></span></div>
        ))}
      </section>
    </>
  );
}

function Championships() {
  return (
    <>
      <CoverBanner id="champ" title={tr('Чемпионаты сезона 2026/27')} sub={tr('Где играют наши команды')} />
      {CHAMPIONSHIPS.map(c => (
        <Card key={c.name}>
          <h2>{c.name}</h2>
          <div className="ks-chips">{c.teams.split(', ').map(t => <Pill key={t} tone="primary">{t}</Pill>)}</div>
          <p className="visually-hidden">{c.teams}</p>
        </Card>
      ))}
    </>
  );
}

function Individual({ cabinet }: { cabinet?: boolean }) {
  return (
    <>
      <CoverBanner id="individual" title={tr('Индивидуальные тренировки')} sub={INDIVIDUAL.note} />
      <Card title={tr('Как проходят')}>
        <p className="ks-lead" style={{ marginBottom: 0 }}>{INDIVIDUAL.lead}</p>
      </Card>
      <Card title={tr('Четыре блока на три месяца')}>
        <div className="ks-tiles">
          {INDIVIDUAL.blocks.map((b, i) => <div className="ks-tile" key={b}><b>{tr('Блок {x}', { x: i + 1 })}</b>{b}</div>)}
        </div>
      </Card>
      <Card title={tr('Расписание')}>
        <div className="ks-chips">{INDIVIDUAL.schedule.map(s => <Pill key={s} tone="primary">{s}</Pill>)}</div>
        {cabinet ? <BookHint /> : <Sign />}
      </Card>
    </>
  );
}

function Goalkeepers({ cabinet }: { cabinet?: boolean }) {
  return (
    <>
      <CoverBanner id="gk" title={tr('Вратарские тренировки')} sub={tr('Отдельная роль в команде')} />
      <Card title={tr('Зачем нужны')}>
        <p className="ks-lead" style={{ marginBottom: 0 }}>{GOALKEEPERS.lead}</p>
      </Card>
      <Card title={tr('Что отрабатываем')}>
        <Checks items={GOALKEEPERS.skills} />
        {cabinet ? <BookHint /> : <Sign />}
      </Card>
    </>
  );
}

// Catalogue prices, exact keys and size choices are live; curated KAIRA copy is display-only.
// No new product description/stock/offer source in the existing API. Unknown items stay neutral.
type CatalogueProduct = {
  id: string; name: string; price: number; photos: string[]; tagline?: string;
  sections: Product['sections']; sizes: string[]; reference?: Product['id'];
};
const CATALOGUE_REFERENCE = new Map<string, Product['id']>([
  ['kit-train', 'train'], ['kit-game', 'game'], ['kit-gk', 'gk'], ['suit', 'suit'], ['rain-front', 'rain'],
]);
function catalogueProduct(kit: string, price: number, sizes: string[]): CatalogueProduct {
  const key = equipmentPhotoKey(kit);
  const reference = PRODUCTS.find(p => p.id === CATALOGUE_REFERENCE.get(key ?? ''));
  const photos = reference?.photos ?? (key ? [key] : []);
  return { id: kit, name: tr(kit), price, photos, tagline: reference?.tagline,
    sections: reference?.sections ?? [], sizes, reference: reference?.id };
}

function ProductCard({ p, onOpen }: { p: CatalogueProduct; onOpen: () => void }) {
  return (
    <button type="button" className="ks-prod" onClick={onOpen}>
      {p.photos[0] ? <Photo name={p.photos[0]} alt="" /> : <span className="ph" aria-hidden="true"><Art id="equipment" size={44} /></span>}
      <span className="ks-row-main">
        <span className="ks-row-title">{p.name}</span>
        {p.tagline && <span className="ks-row-sub">{p.tagline}</span>}
      </span>
      <span className="pr">{p.price} {currency()}</span>
    </button>
  );
}

function ProductDetail({ p, onOrder, sizesUnknown }: { p: CatalogueProduct; onOrder?: () => void; sizesUnknown: boolean }) {
  const referenceRows = p.reference === 'suit' && !sizesUnknown
    ? SUIT_SIZES.filter(r => p.sizes.includes(String(r[0]))) : [];
  return (
    <>
      <h1 className="ks-ptitle">{p.name}</h1>
      <p className="ks-pprice">{p.price} {currency()}</p>
      {p.tagline && <p className="ks-hint" style={{ marginTop: 0 }}>{p.tagline}</p>}
      {p.photos.length > 0 && (
        <Gallery className="ks-gallery flush" keys={p.photos} alt={p.name} />
      )}
      <Card>
        {p.sections.map(x => (
          <div key={x.label} className="ks-eq-sec">
            <p className="ks-label">{x.label}</p>
            <p className="ks-lead" style={{ margin: 0 }}>{x.text}</p>
          </div>
        ))}
        <div className="ks-eq-sec">
          <p className="ks-label">{tr('Размеры')}</p>
          <p className="ks-lead" style={{ margin: 0 }}><b>{sizesUnknown
            ? tr('Размеры пока недоступны')
            : p.sizes.length === 1 && p.sizes[0] === ONE_SIZE ? tr('Один размер для всех')
            : p.sizes.length > 0 ? p.sizes.join(' / ') : tr('Размеры не заданы')}</b></p>
        </div>
      </Card>
      {referenceRows.length > 0 && (
        <Card title={tr('Размерная таблица')}>
          <table className="ks-table">
            <thead><tr><th>{tr('Рост, см')}</th><th>{tr('Длина кофты')}</th><th>{tr('Брюки, внутр.')}</th><th>{tr('Брюки, внеш.')}</th></tr></thead>
            <tbody>{referenceRows.map(r => <tr key={r[0]}><th scope="row">{r[0]}</th><td>{r[3]}</td><td>{r[1]}</td><td>{r[2]}</td></tr>)}</tbody>
          </table>
          <p className="ks-hint">{tr('Длины в сантиметрах, включают пояс и манжеты. Допуск ±1 см. Размеры можно примерить на тренировке.')}</p>
        </Card>
      )}
      <OrderButtons onOrder={onOrder} />
    </>
  );
}

function Equipment({ product, setProduct, onOrder }: { product: string | null; setProduct: (id: string | null) => void; onOrder?: () => void }) {
  const { kits, sizes, catalogError, sizesError, sizesLoading, refresh } = useOrderCatalog();
  const products = (kits ?? []).map(k => catalogueProduct(k.kit, k.price, sizes[k.kit] ?? []));
  const cur = products.find(p => p.id === product);
  const retry = <button type="button" className="ks-btn secondary" onClick={refresh}>{tr('Повторить')}</button>;
  if (catalogError) return <Card><p role="alert">{tr('Не удалось загрузить каталог экипировки.')}</p>{retry}</Card>;
  if (!kits) return <Card><p role="status">{tr('Загрузка…')}</p></Card>;
  if (product !== null) {
    if (!cur) return <Card><p role="status">{tr('Этой вещи нет в каталоге.')}</p></Card>;
    return <>
      {sizesError && <Card><p role="alert">{tr('Размеры пока недоступны')}</p>{retry}</Card>}
      <ProductDetail p={cur} onOrder={onOrder} sizesUnknown={sizesError || sizesLoading} />
    </>;
  }
  return (
    <>
      <CoverBanner id="equipment" title={tr('Экипировка')} sub={tr('Каталог с фото')} />
      {products.length > 0
        ? <section className="ks-card" style={{ padding: 0 }}>
            {products.map(p => <ProductCard key={p.id} p={p} onOpen={() => setProduct(p.id)} />)}
          </section>
        : <Card><p role="status">{tr('В каталоге пока нет товаров')}</p></Card>}
      {products.length > 0 && <Card title={tr('Размеры и заказ')}>
        <p className="ks-hint" style={{ marginTop: 0 }}>{tr('Скидку за комплект посчитает клуб.')}</p>
        <OrderButtons onOrder={onOrder} />
        <ClubLink kind="installment" className="ks-btn secondary">{tr('Вопросы по рассрочке')}</ClubLink>
      </Card>}
    </>
  );
}

const photo = (n: string, alt: string) => <ZoomPhoto name={n} alt={alt} className="ks-photo" />;
const Eyebrow = ({ children }: { children: string }) => <p className="ks-eyebrow">{children}</p>;

// Winter Camp 2027: одна лента секций в порядке презентации (docs/CAMP_GUEST_SECTION_ACCEPTANCE.md)
function Camp({ cabinet }: { cabinet?: boolean }) {
  const C = CAMP;
  const nav = useNav();
  return (
    <>
      <CoverBanner id="camp" title={C.title} sub={`${C.short} · ${C.groups}`} photo="camp-hero" />
      {cabinet && (
        <button type="button" className="ks-btn" style={{ marginBottom: 12 }} onClick={() => nav.push('ab.camps')}>
          {tr('Записаться')}
        </button>
      )}
      <Card>
        <Eyebrow>{C.atmosphere.label}</Eyebrow>
        <h2 className="ks-h">{C.atmosphere.title}</h2>
        {photo('camp-snow', tr('Футболисты на снегу'))}
        <p className="ks-lead">{C.atmosphere.text}</p>
        <p className="ks-hint">{C.atmosphere.note}</p>
      </Card>
      <Card>
        <Eyebrow>{C.program.label}</Eyebrow>
        <h2 className="ks-h">{C.program.title}</h2>
        {photo('camp-field', tr('Тренировка на поле'))}
        <p className="ks-callout"><b>{C.program.lead}</b></p>
        <p className="ks-lead" style={{ marginBottom: 0 }}>{C.program.text}</p>
      </Card>
      <Card>
        <Eyebrow>{C.hotel.label}</Eyebrow>
        <h2 className="ks-h">{C.hotel.title}</h2>
        {photo('camp-room', tr('Номер в отеле'))}
        <p className="ks-label">{C.hotel.lead}</p>
        <Checks items={C.hotel.items} />
      </Card>
      <Card>
        <Eyebrow>{C.ages.label}</Eyebrow>
        <h2 className="ks-h">{C.ages.title}</h2>
        {photo('camp-ages', tr('Занятие по возрастам'))}
        <ul className="ks-steps2">
          {C.ages.items.map(a => <li key={a.group}><b>{a.group}</b>{a.text}</li>)}
        </ul>
      </Card>
      <Card>
        <Eyebrow>{C.life.label}</Eyebrow>
        <h2 className="ks-h">{C.life.title}</h2>
        <div className="ks-two">{photo('camp-life1', tr('Команда в свободное время'))}{photo('camp-life2', tr('Командный вечер'))}</div>
        <ul className="ks-steps2" style={{ marginTop: 10 }}>
          {C.life.day.map(d => <li key={d.title}><b>{d.title}</b>{d.text}</li>)}
        </ul>
      </Card>
      <Card>
        <Eyebrow>{C.family.label}</Eyebrow>
        <h2 className="ks-h">{C.family.title}</h2>
        {photo('camp-family', tr('Футболист на сборах'))}
        <p className="ks-lead"><b>{C.family.lead}</b></p>
        <p className="ks-lead">{C.family.text}</p>
        <p className="ks-hint">{C.family.note}</p>
      </Card>
      <Card>
        <Eyebrow>{C.result.label}</Eyebrow>
        <h2 className="ks-h">{C.result.title}</h2>
        <div className="ks-nums">{C.result.numbers.map(([n, l]) => <div key={l}><b>{n}</b><span>{l}</span></div>)}</div>
        <p className="ks-lead" style={{ marginTop: 12 }}>{C.result.text}</p>
        <p className="ks-hint">{C.result.note}</p>
      </Card>
      <Card>
        <Eyebrow>{C.price.label}</Eyebrow>
        <h2 className="ks-h">{C.price.title}</h2>
        {C.price.tariffs.map(t => <Price key={t.name} name={t.name} note={t.note} price={t.price} />)}
        <p className="ks-hint">{C.price.transfer}</p>
        <p className="ks-callout"><b>{C.price.booking}</b><br /><b>{C.price.full}</b></p>
      </Card>
      <Card>
        <Eyebrow>{C.installment.label}</Eyebrow>
        <h2 className="ks-h">{C.installment.title}</h2>
        {photo('camp-promo', tr('Новогоднее предложение: рассрочка на три месяца'))}
        <p className="ks-lead">{C.installment.lead}</p>
        <ul className="ks-steps2">
          {C.installment.steps.map(x => <li key={x.amount}><b>{x.amount} · {x.due}</b>{x.text}</li>)}
        </ul>
        <p className="ks-callout"><b>{C.installment.total}</b></p>
        <p className="ks-hint">{C.installment.note}</p>
        <ClubLink kind="installment" className="ks-btn secondary">{C.installment.contact}</ClubLink>
      </Card>
      <Card>
        {photo('camp-team', tr('Участники Winter Camp'))}
        <h2 className="ks-h">{C.cta.title}</h2>
        <p className="ks-lead">{C.short}</p>
        <p className="ks-hint">{C.cta.note}</p>
        <ClubLink kind="adminChat" className="ks-btn secondary">{tr('Остались вопросы? Написать администратору')}</ClubLink>
      </Card>
    </>
  );
}

const TILES: { id: Exclude<CoverId, 'channel'>; title: string; sub: string; wide?: boolean; photo?: string }[] = [
  { id: 'camp', title: CAMP.title, sub: CAMP.short, wide: true, photo: 'camp-hero' },
  { id: 'branches', title: tr('Филиалы'), sub: tr('Три филиала и карты') },
  { id: 'champ', title: tr('Чемпионаты'), sub: tr('Сезон 2026/27') },
  { id: 'individual', title: tr('Индивидуальные'), sub: tr('До 3 футболистов на тренера') },
  { id: 'gk', title: tr('Вратарские'), sub: tr('Отдельные тренировки') },
  { id: 'equipment', title: tr('Экипировка'), sub: tr('Каталог с фото') },
];
const SCREENS: Record<Exclude<CoverId, 'channel'>, (p: { cabinet?: boolean }) => ReactNode> = { branches: Branches, champ: Championships, individual: Individual, gk: Goalkeepers, equipment: () => null, camp: Camp };

// «О клубе» для гостя, ребенка и тренера без назначенных групп: только открытая информация, без данных детей и результатов игроков.
// Главный экран — плитки-разделы; каждый раздел открывается отдельным экраном.
export default function About({ role, onChangeRole, onBack, cabinet, onOrder }: { role: Role | null; onChangeRole: () => void; onBack?: () => void; cabinet?: boolean; onOrder?: () => void }) {
  // раздел, товар и материалы — записи стека: «Назад» и системная кнопка идут по шагам, плитки остаются на прежнем месте
  const nav = useNav();
  const open = (useSubEntry('ab.open')?.params.id as Id | undefined) ?? null;
  const product = (useSubEntry('ab.product')?.params.id as string | undefined) ?? null;
  const materials = (useSubEntry('ab.materials')?.params.s as ArticleSection | undefined) ?? null;
  const setOpen = (id: Id) => nav.push('ab.open', { id });
  const setProduct = (id: string | null) => (id ? nav.push('ab.product', { id }) : nav.back());
  const setMaterials = (s: ArticleSection) => nav.push('ab.materials', { s });

  const campsOpen = Boolean(useSubEntry('ab.camps'));
  const inbox = useSubEntry('trial.inbox');
  // #1220: «Мои заявки» только при подтвержденной сервером своей заявке; ошибка не равна ни «есть», ни «нет».
  // Проверка повторяется при возврате на главный экран (после отправки формы) и по кнопке «Повторить».
  const clubTitle = useClub()?.title ?? null;
  const content = useClubContent();
  const channelUrl = useClubUrl('channel');
  const [trials, setTrials] = useState<'unknown' | 'none' | 'some' | 'error'>('unknown');
  const [trialCheck, setTrialCheck] = useState(0);
  const checkTrials = role !== 'child' && role !== null;
  const remoteOpen = Boolean(useSubEntry('ab.remote')) && role !== 'child'; // подписка «Тренер онлайн» (#265)
  const campAppsOpen = Boolean(useSubEntry('ab.campapps')) && role !== 'child'; // статус гостевых заявок на сборы (#1223)
  const onMain = !open && !inbox && !campsOpen && !campAppsOpen && !materials && !remoteOpen;
  const { apps: campApps, reload: recheckCampApps } = useCampApplications(checkTrials && onMain);
  const campAppsEntry = !checkTrials || campApps === 'loading' ? 'none' : campApps === 'error' ? 'error' : campApps.length ? 'some' : 'none';
  const remote = useRemoteEntry(onMain && (role === 'guest' || role === 'parent'));
  useEffect(() => {
    if (!checkTrials || !onMain) return;
    let active = true;
    supabase.rpc('my_trials').then(
      (r: { data: unknown[] | null; error: unknown }) => { if (active) setTrials(r.error ? 'error' : r.data?.length ? 'some' : 'none'); },
      () => { if (active) setTrials('error'); },
    );
    return () => { active = false; };
  }, [checkTrials, onMain, trialCheck]);
  if (inbox && role !== 'child') return <TrialInbox allowNewTrial={!cabinet} />;
  if (remoteOpen) return <RemoteCoach onBack={() => nav.back()} />;
  if (campsOpen) return <ParentCamps onBack={() => nav.back()} />;
  if (campAppsOpen) return <CampApplicationsMine onBack={() => nav.back()} onCamp={() => nav.push('ab.camps')} />;
  if (materials) return <ClubArticles role={role === 'parent' ? 'parent' : 'guest'} section={materials} onBack={() => nav.back()} />;

  // «Экипировка» не для гостя (#234): плитки нет, а прямое открытие раздела закрыто. Родителю раздел остается.
  // Сбор, чемпионаты, цены и описания тренировок в коде принадлежат Kickstart: другому клубу остаются только филиалы (#1236 Т3).
  const own = content === 'own';
  const tiles = !own ? TILES.filter(t => t.id === 'branches').map(t => ({ ...t, sub: tr('Адреса и карты') }))
    : role === 'guest' ? TILES.filter(t => t.id !== 'equipment') : TILES;
  const showTrial = role !== 'child' && !cabinet;
  if (open && (own || open === 'trial' || open === 'branches') && (open !== 'trial' || showTrial) && (open !== 'equipment' || (role !== 'guest' && role !== null))) {
    const Screen = open === 'trial' ? null : SCREENS[open];
    return (
      <main className="page">
        <BackNav onBack={() => nav.back()} managed />
        {open === 'equipment' ? <Equipment product={product} setProduct={setProduct} onOrder={onOrder} /> : Screen ? <Screen cabinet={cabinet} /> : <TrialForm startOpen journey />}
      </main>
    );
  }
  // Главная V3 (#1258): гость, публичный вход, родитель (кабинет) и ребенок. Тренер без групп сохраняет прежний экран.
  if (role !== 'coach') {
    const variant = role === 'parent' ? 'parent' : role === 'child' ? 'child' : 'guest';
    return (
      <main className="page">
        {onBack && <BackNav onBack={onBack} managed />}
        <GuestHome
          variant={variant}
          cabinet={cabinet}
          trials={trials}
          onTrial={() => setOpen('trial')}
          onChangeRole={!onBack && !cabinet ? onChangeRole : undefined}
          onInbox={() => nav.push('trial.inbox')}
          onRetry={() => setTrialCheck(n => n + 1)}
          campApps={campAppsEntry}
          onCampApps={() => nav.push('ab.campapps')}
          onCampAppsRetry={recheckCampApps}
          onOpen={setOpen}
          onRemote={remote ? () => nav.push('ab.remote') : undefined}
          onMaterials={setMaterials}
          onArticle={id => { setMaterials('news'); nav.push('ca.article', { id }); }}
        />
      </main>
    );
  }
  return (
    <main className="page">
      {onBack && <BackNav onBack={onBack} managed />}
      <div className="ks-intro">
        <h1 aria-hidden={clubTitle ? undefined : true}>{clubTitle ?? '\u00a0'}</h1>
        <p className="muted">{content === 'own' && `${tr('Футбольная школа в Тбилиси.')} `}{!showTrial ? tr('Выберите раздел.') : tr('Запишитесь на пробную тренировку или выберите раздел.')}</p>
        {showTrial && <button type="button" className="ks-btn" onClick={() => setOpen('trial')}>{tr('Записаться на пробную')}</button>}
        <ClubLink kind="adminChat" className="ks-btn secondary">{tr('Написать администратору')}</ClubLink>
        {checkTrials && trials === 'some' && <button type="button" className="ks-btn secondary" onClick={() => nav.push('trial.inbox')}>{tr('Мои заявки')}</button>}
        {campAppsEntry === 'some' && <button type="button" className="ks-btn secondary" onClick={() => nav.push('ab.campapps')}>{tr('Заявки на сборы')}</button>}
        {campAppsEntry === 'error' && <p className="muted">{tr('Не удалось проверить заявки на сборы')} <button type="button" className="link-btn" onClick={recheckCampApps}>{tr('Повторить')}</button></p>}
        {checkTrials && trials === 'error' && <p className="muted">{tr('Не удалось проверить ваши заявки')} <button type="button" className="link-btn" onClick={() => setTrialCheck(n => n + 1)}>{tr('Повторить')}</button></p>}
      </div>
      {!cabinet && (
        <>
          <ListRow title={tr('Новости клуба')} sub={[SECTION_HINT.news]} onClick={() => setMaterials('news')} />
          <ListRow title={tr('Турниры и матчи')} sub={[SECTION_HINT.tournaments]} onClick={() => setMaterials('tournaments')} />
          <ListRow title={tr('Материалы клуба')} sub={[SECTION_HINT.article]} onClick={() => setMaterials('article')} />
        </>
      )}
      <section className="ks-card">
        <h2>{tr('Вы вошли как тренер')}</h2>
        <p className="muted">{tr('Администратор клуба назначит вам группы, после этого здесь появятся отметки, матчи и баллы. Пока доступна открытая информация о клубе.')}</p>
      </section>
      <div className="ks-hub">
        {tiles.map(t => <CoverTile key={t.id} {...t} onClick={() => setOpen(t.id)} />)}
        {channelUrl && <CoverTile id="channel" title={tr('Наш канал')} sub={tr('Новости и фото клуба')} href={channelUrl} />}
      </div>
      {!onBack && (
        <button type="button" className="ks-btn secondary" onClick={onChangeRole}>
          {tr('Сменить роль')}
        </button>
      )}
    </main>
  );
}
