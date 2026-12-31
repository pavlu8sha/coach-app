import myfcappLogo from '../ui/myfcapp.svg';
import type { ReactNode } from 'react';
import { EmptyState, SkeletonRows } from '../ui/components';
import { tr } from '../i18n';
import { sharedBotAddress } from '../lib/sharedBotAddress';

export default function Message(props: { title: string; text?: string; action?: { label: string; run: () => void } }) {
  return (
    <main className="page center">
      <h1>{props.title}</h1>
      {props.text && <p className="muted">{props.text}</p>}
      {props.action && (
        <button className="ks-btn" onClick={props.action.run}>
          {props.action.label}
        </button>
      )}
    </main>
  );
}

/** Экран первой загрузки: логотип и индикатор по центру. У общего бота своя эмблема и подпись MyFCApp. */
export function Splash() {
  return (
    <main className="ks-splash" role="status" aria-label={tr('Загрузка')}>
      {sharedBotAddress() ? (
        <>
          <img src={myfcappLogo} alt="" width="112" height="112" />
          <b className="ks-splash-name">MyFCApp</b>
        </>
      ) : (
        <>
          <img className="ks-logo-light" src="/icon-192.png" alt="" width="112" height="112" />
          <img className="ks-logo-dark" src="/logo-dark.png" alt="" width="112" height="112" />
        </>
      )}
      <span className="ks-spinner" aria-hidden="true" />
    </main>
  );
}

/** Загрузка: скелетон без выдуманных данных. Заголовок экрана известен заранее, его показываем сразу, чтобы он не появлялся рывком. */
export function Loading(props: { title?: string; rows?: number; avatar?: boolean; card?: boolean; bar?: boolean }) {
  return (
    <div className="page" role="status" aria-label={tr('Загрузка')}>
      {props.title && <h1>{props.title}</h1>}
      <SkeletonRows count={props.rows ?? 4} avatar={props.avatar} card={props.card} bar={props.bar} />
    </div>
  );
}

/** Ошибка загрузки с повтором. Повтор безопасен: экраны только читают данные. */
export function Failure(props: { title: string; text: string; onRetry: () => void; back?: ReactNode; embedded?: boolean }) {
  const Wrap = props.embedded ? 'div' : 'main'; // внутри другого экрана вложенный main недопустим
  return (
    <Wrap className="page">
      {props.back}
      <EmptyState icon="alert" title={props.title} text={props.text} action={{ label: tr('Повторить'), run: props.onRetry }} />
    </Wrap>
  );
}
