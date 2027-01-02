import myfcappLogo from '../ui/myfcapp.svg';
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

export { Loading, Failure } from '../ui/LoadState';
