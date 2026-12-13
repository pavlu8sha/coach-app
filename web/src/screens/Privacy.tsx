import { CONSENT } from '../lib/consent';
import { lang } from '../i18n';
import { BackNav } from '../ui/nav';

// Правила обработки персональных данных: текст юриста клуба (lib/consent.ts), на отдельном экране; язык тот же, что выбран в приложении (решение Павла 13.12.2026).
export default function Privacy({ onBack }: { onBack: () => void }) {
  const c = CONSENT[lang()];
  return (
    <div className="policy-wrap">
    <section className="ks-card policy-doc">
      <BackNav onBack={onBack} managed />
      <h1>{c.heading}</h1>
      <p className="muted">FC Kickstart · {c.title}</p>
      {c.intro.map((t, i) => (
        <p key={i}>{t}</p>
      ))}
      {c.sections.map(sec => (
        <div key={sec.h}>
          <h2 className="ks-sub">{sec.h}</h2>
          {sec.blocks.map((b, i) =>
            typeof b === 'string' ? (
              <p key={i}>{b}</p>
            ) : (
              <ul key={i} className="policy">
                {b.map((t, j) => (
                  <li key={j}>{t}</li>
                ))}
              </ul>
            ),
          )}
        </div>
      ))}
      <p className="muted">{c.version}</p>
    </section>
    </div>
  );
}
