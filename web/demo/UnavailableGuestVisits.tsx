import { lang, tr } from '../src/i18n';
export default function GuestVisits(_props: unknown) {
  return <section className="ks-card"><h2>{tr('Доп. посещения')}</h2><p className="muted">{lang()==='en'?'Unavailable in demo. Use group attendance above.':'Недоступно в демо. Попробуйте групповые отметки выше.'}</p></section>;
}
