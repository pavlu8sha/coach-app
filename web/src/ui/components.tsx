// UI-kit Mini App: React-компоненты по образцу приложения тренеров. Пока не используются экранами —
// подключение по шагам из docs/MINIAPP_UI_PLAN.md. Стили — ui/tokens.css и ui/kit.css.
import { useEffect, useId, useRef, type FocusEvent, type ReactNode } from 'react';
import { dirtyGuard } from '../nav/dirtyGuard';
import { tr } from '../i18n';
import { keepNavAtBottom } from './navKeeper';

export type Tone = 'success' | 'danger' | 'warning' | 'primary' | 'neutral';

/** Пилюля статуса. Смысл передает текст; цвет и точка — дополнительный признак. */
export function Pill({ tone = 'neutral', dot = false, children }: { tone?: Tone; dot?: boolean; children: ReactNode }) {
  return <span className={`ks-pill ${tone === 'neutral' ? '' : tone}${dot ? ' dot' : ''}`}>{children}</span>;
}

/** Инициалы из ФИ: «Amodeo Nolan» → «AN». */
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map(w => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

export function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  return (
    <span className={`ks-avatar${large ? ' lg' : ''}`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

/** Строка списка: аватар, заголовок, подписи, статус справа, стрелка. С onClick — кнопка. */
export function ListRow(props: { title: string; sub?: ReactNode[]; avatar?: string; avatarContent?: ReactNode; end?: ReactNode; onClick?: () => void; selected?: boolean; endInline?: boolean; icon?: NavIcon }) {
  const inner = (
    <>
      {props.avatarContent ?? (props.avatar !== undefined && <Avatar name={props.avatar} />)}
      {props.icon && (
        <span className="ks-row-ico" aria-hidden="true">
          <NavSvg icon={props.icon} size={22} />
        </span>
      )}
      <span className="ks-row-main">
        <span className="ks-row-title">{props.title}</span>
        {props.sub?.map((s, i) => (
          <span className="ks-row-sub" key={i}>
            {s}
          </span>
        ))}
      </span>
      {(props.end || props.onClick) && (
        <span className="ks-row-end">
          {props.end}
          {props.onClick && (props.selected ? <span className="ks-row-tick" aria-hidden="true" /> : <span className="ks-chev" aria-hidden="true" />)}
        </span>
      )}
    </>
  );
  return props.onClick ? (
    <button type="button" className={`${props.selected ? 'ks-row selected' : 'ks-row'}${props.endInline ? ' ks-row-end-inline' : ''}`} aria-pressed={props.selected === undefined ? undefined : props.selected} onClick={props.onClick}>
      {inner}
    </button>
  ) : (
    <div className={props.endInline ? 'ks-row ks-row-end-inline' : 'ks-row'}>{inner}</div>
  );
}

/** Сегментный переключатель: legacy-вкладки или явно выбранная группа кнопок-фильтров. */
export function Segmented<T extends string>(props: {
  value: T;
  // Команда перехода в ряду фильтров не имеет состояния «нажато».
  items: { value: T; label: string; action?: boolean }[];
  onChange: (v: T) => void;
  label: string;
  mode?: 'tabs' | 'filter';
  wrap?: boolean;
  row?: boolean;
  disabled?: boolean;
}) {
  const filter = props.mode === 'filter';
  return (
    <div className={props.row ? 'ks-seg row' : props.items.length > 4 || props.wrap ? 'ks-seg many' : props.items.length === 4 ? 'ks-seg quad' : props.items.length === 2 ? 'ks-seg pair' : 'ks-seg'} role={filter ? 'group' : 'tablist'} aria-label={props.label}>
      {props.items.map(it => (
        <button key={it.value} type="button"
          role={filter ? undefined : 'tab'}
          aria-selected={filter ? undefined : it.value === props.value}
          aria-pressed={filter && !it.action ? it.value === props.value : undefined}
          disabled={props.disabled} onClick={() => props.onChange(it.value)}>
          {it.label}
        </button>
      ))}
    </div>
  );
}

/** Тумблер в строке с подписью (например, «Только не оплатившие»). */
export function SwitchRow(props: { label: string; checked: boolean; onChange: (v: boolean) => void; id: string; disabled?: boolean }) {
  return (
    <div className="ks-switch-row" onClick={e => { if (!props.disabled && !(e.target as HTMLElement).closest('button')) props.onChange(!props.checked); }}>
      <span id={props.id + '-l'}>{props.label}</span>
      <button type="button" className="ks-switch" role="switch" disabled={props.disabled} aria-checked={props.checked} aria-labelledby={props.id + '-l'} onClick={() => props.onChange(!props.checked)}>
        <span aria-hidden="true" />
      </button>
    </div>
  );
}

const SEARCH_ICON = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="M21 21l-4.3-4.3" />
  </svg>
);

// Запас убирается после нажатия: на mousedown поле теряет фокус, и если страница станет короче раньше click,
// список уедет из-под пальца и первое нажатие пропадет.
let kbdTimer = 0;
let pressed = false;
const onPress = () => { pressed = true; };
const onRelease = () => { pressed = false; };
const watchPress = (on: boolean) => {
  const act = on ? 'addEventListener' : 'removeEventListener';
  window[act]('pointerdown', onPress, true);
  window[act]('pointerup', onRelease, true);
  window[act]('pointercancel', onRelease, true);
  if (!on) pressed = false;
};
const dropKbdSpace = () => {
  if (pressed) { kbdTimer = window.setTimeout(dropKbdSpace, 100); return; }
  document.documentElement.classList.remove('ks-kbd');
  watchPress(false);
};
/**
 * Поле поиска у верхнего края экрана, пока открыта клавиатура: результаты
 * (они ниже поля) остаются видимы над клавиатурой, без прокрутки вручную.
 * Класс ks-kbd на <html> добавляет запас снизу, чтобы страница могла проскроллиться.
 */
export const searchFocusProps = {
  onFocus(e: FocusEvent<HTMLInputElement>) {
    const el = e.currentTarget;
    window.clearTimeout(kbdTimer);
    watchPress(true);
    document.documentElement.classList.add('ks-kbd');
    const scroll = () => { if (document.activeElement === el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
    window.setTimeout(scroll, 50);
    window.setTimeout(scroll, 350); // клавиатура уже открылась и размер экрана изменился
  },
  onBlur() {
    window.clearTimeout(kbdTimer);
    kbdTimer = window.setTimeout(dropKbdSpace, 350);
  },
};

/** Подсказки имен: на iPhone показываются в полосе над клавиатурой, как в старом приложении. */
export function NameDatalist({ id, names }: { id: string; names: string[] }) {
  return <datalist id={id}>{[...new Set(names)].map(n => <option key={n} value={n} />)}</datalist>;
}

/** Поле поиска со значком и крестиком: крестик стирает текст, курсор остается в поле. id нужен, когда подпись над полем задана через label htmlFor. */
export function SearchInput(props: { value: string; onChange: (v: string) => void; placeholder: string; label?: string; id?: string; suggestions?: string[] }) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="ks-search">
      {SEARCH_ICON}
      <input ref={input} id={props.id} className="ks-input" value={props.value} placeholder={props.placeholder} aria-label={props.label} onChange={e => props.onChange(e.target.value)} list={props.suggestions ? listId : undefined} autoComplete="off" {...searchFocusProps} />
      {props.value !== '' && (
        // preventDefault на mousedown: поле не теряет фокус, клавиатура на телефоне не закрывается
        <button type="button" className="ks-search-clear" aria-label={tr('Очистить поиск')} onMouseDown={e => e.preventDefault()} onClick={() => { props.onChange(''); input.current?.focus(); }}>
          <span aria-hidden="true">
            <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M2 2l8 8M10 2l-8 8" /></svg>
          </span>
        </button>
      )}
      {props.suggestions && <NameDatalist id={listId} names={props.suggestions} />}
    </div>
  );
}

/** Скелетон списка на время загрузки. Геометрия как у ListRow (ks-row), чтобы список не прыгал. */
export function SkeletonRows({ count = 4, avatar = true, card = false, bar = false }: { count?: number; avatar?: boolean; card?: boolean; bar?: boolean }) {
  return (
    <div aria-hidden="true">
      {bar && <div className="ks-skel-bar" />}
      {Array.from({ length: count }, (_, i) =>
        card ? (
          <div className="ks-skel card" key={i}>
            <i style={{ width: '45%' }} />
            <i style={{ width: '80%' }} />
            <i style={{ width: '60%' }} />
          </div>
        ) : (
          <div className="ks-skel" key={i}>
            {avatar && <i className="av" />}
            <span className="t">
              <i style={{ width: '60%' }} />
              <i style={{ width: '40%' }} />
            </span>
          </div>
        ),
      )}
    </div>
  );
}

const ICONS: Record<'users' | 'box' | 'search' | 'alert' | 'trophy' | 'calendar', ReactNode> = {
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  trophy: (
    <>
      <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z" />
      <path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3" />
    </>
  ),
  users: (
    <>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  box: (
    <>
      <path d="M21 8l-9-5-9 5v8l9 5 9-5z" />
      <path d="M3 8l9 5 9-5M12 13v8" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.3-4.3" />
    </>
  ),
  alert: (
    <>
      <path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
      <path d="M12 9v4M12 17h.01" />
    </>
  ),
};

/** Пустое состояние / ошибка загрузки с действием («Повторить», «Сбросить фильтры»). */
export function EmptyState(props: { icon: keyof typeof ICONS; title: string; text?: string; action?: { label: string; run: () => void } }) {
  return (
    <div className="ks-empty" role="status">
      <svg viewBox="0 0 24 24" width="36" height="36" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {ICONS[props.icon]}
      </svg>
      <b>{props.title}</b>
      {props.text && <p>{props.text}</p>}
      {props.action && (
        <button type="button" className="ks-btn" onClick={props.action.run}>
          {props.action.label}
        </button>
      )}
    </div>
  );
}

const NAV_ICONS = {
  video: (
    <>
      <rect x="3" y="6" width="12" height="12" rx="2" />
      <path d="M15 10.5l6-3v9l-6-3z" />
    </>
  ),
  child: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 14a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  trophy: ICONS.trophy,
  more: (
    <>
      <circle cx="5" cy="12" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="19" cy="12" r="1.5" />
    </>
  ),
  wallet: (
    <>
      <path d="M3 7a2 2 0 0 1 2-2h14v2" />
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M16 14h2" />
    </>
  ),
  inbox: (
    <>
      <path d="M22 12h-6l-2 3h-4l-2-3H2" />
      <path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z" />
    </>
  ),
  users: ICONS.users,
  chart: (
    <>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  'clipboard-check': (
    <>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 2.5h6V6H9zM9 13.5l2 2 4-4" />
    </>
  ),
  ticket: (
    <>
      <path d="M4 6h16a1 1 0 0 1 1 1v3a2 2 0 0 0 0 4v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-3a2 2 0 0 0 0-4V7a1 1 0 0 1 1-1z" />
      <path d="M14 8v1.5M14 11.25v1.5M14 14.5V16" />
    </>
  ),
  bell: <path d="M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3zM10 20a2.5 2.5 0 0 0 4 0" />,
  dumbbell: <path d="M6 8v8M3.5 10v4M18 8v8M20.5 10v4M6 12h12" />,
  package: ICONS.box,
  tent: <path d="M3 20h18M12 5L4.5 20M12 5l7.5 15M10 20l2-5 2 5" />,
  image: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="M21 16l-5-5L6 20" />
    </>
  ),
  'book-open': <path d="M12 6.5C10.5 5.3 8.2 5 4 5v12c4.2 0 6.5.3 8 1.5 1.5-1.2 3.8-1.5 8-1.5V5c-4.2 0-6.5.3-8 1.5zM12 6.5V18.5" />,
  'user-plus': (
    <>
      <circle cx="9" cy="8" r="4" />
      <path d="M2 21a7 7 0 0 1 14 0M19 8v6M16 11h6" />
    </>
  ),
  'user-minus': (
    <>
      <circle cx="9" cy="8" r="4" />
      <path d="M2 21a7 7 0 0 1 14 0M16 11h6" />
    </>
  ),
  star: <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" />,
  layers: (
    <>
      <path d="M12 3l9 5-9 5-9-5z" />
      <path d="M3 12.5l9 5 9-5M3 17l9 5 9-5" />
    </>
  ),
  'user-round-cog': (
    <>
      <circle cx="10" cy="8" r="4" />
      <path d="M3 21a7 7 0 0 1 11-5.7" />
      <circle cx="18" cy="18" r="2" />
      <path d="M18 14v1M18 21v1M14 18h1M21 18h1" />
    </>
  ),
  tag: (
    <>
      <path d="M3.5 12.5V4.5h8l9 9-8 8z" />
      <circle cx="8" cy="9" r="1.2" />
    </>
  ),
  'wallet-cards': (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 10h18M7 15h3" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="6" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3M16.2 7.8l2.1-2.1M16.2 16.2l2.1 2.1M7.8 16.2l-2.1 2.1M7.8 7.8L5.7 5.7" />
    </>
  ),
  'calendar-clock': (
    <>
      <path d="M20 11V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M4 10h16M8 3v4M16 3v4" />
      <circle cx="17" cy="17" r="4" />
      <path d="M17 15v2l1.2 1" />
    </>
  ),
  'list-check': <path d="M10 6h10M10 12h10M10 18h10M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5 2.5-2.5M3.5 18l1.5 1.5 2.5-2.5" />,
  'sliders-horizontal': (
    <>
      <path d="M3 7h9M16 7h5M3 17h5M12 17h9" />
      <circle cx="14" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
};

/** Шеврон «назад/вперед» (контурный SVG 24×24, stroke 1.8) для кнопок листания, например месяцев календаря. */
export function ChevronSvg(props: { dir: 'left' | 'right'; size?: number }) {
  const size = props.size ?? 20;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={props.dir === 'left' ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />
    </svg>
  );
}

/** Нижняя навигация: иконка и подпись, текущий раздел — aria-current. Закреплена внизу с учетом безопасной зоны. */
export type NavIcon = keyof typeof NAV_ICONS;

/** Контурная иконка из словаря NAV_ICONS (24×24, stroke 1.8): нижняя панель и каталоги разделов. */
export function NavSvg(props: { icon: NavIcon; size?: number; className?: string }) {
  const size = props.size ?? 24;
  return (
    <svg className={props.className} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {NAV_ICONS[props.icon]}
    </svg>
  );
}

export function BottomNav<T extends string>(props: { value: T; items: { value: T; label: string; icon: NavIcon; ariaLabel?: string }[]; onChange: (v: T) => void; onReselect?: () => void; label: string; typing?: boolean }) {
  // #1328: пока в поле открыта клавиатура, на телефоне меню прячется (CSS), чтобы не закрывать поле и не ловить касания.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => nav.current ? keepNavAtBottom(nav.current) : undefined, []); // меню не отстает от нижнего края на iPhone
  return (
    <nav ref={nav} className={props.typing ? 'ks-bottomnav is-typing' : 'ks-bottomnav'} aria-label={props.label}>
      <div>
        {props.items.map(it => (
          <button key={it.value} type="button" aria-label={it.ariaLabel} aria-current={it.value === props.value ? 'page' : undefined} onClick={() => (it.value === props.value ? (props.onReselect ? props.onReselect() : props.onChange(it.value)) : dirtyGuard.leave(() => props.onChange(it.value)))}>
            <NavSvg icon={it.icon} />
            <span>{it.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}

/** Кнопка «Назад» на вложенном экране. */
export function BackButton(props: { onClick: () => void }) {
  return (
    <button type="button" className="ks-back" onClick={props.onClick}>
      <span className="ks-chev back" aria-hidden="true" />
      {tr('Назад')}
    </button>
  );
}
