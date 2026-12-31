import { fmtDate } from '../lib/coach';
import { useCampApplications } from '../lib/campApplications';
import { EmptyState, Pill } from '../ui/components';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';

// «Заявки на сборы»: что решил клуб (#1223, docs/acceptance/camp-guest-web-ui.md, Э11–Э12). Только собственные заявки, их отдает база.
const STATES: Record<string, { label: string; tone: 'success' | 'warning' | 'neutral' | 'danger'; text: string }> = {
  new: { label: tr('На рассмотрении'), tone: 'warning', text: tr('Администратор проверит заявку. Место пока не забронировано.') },
  approved: { label: tr('Принята'), tone: 'success', text: tr('Ребенок записан на сбор.') },
  rejected: { label: tr('Отклонена'), tone: 'danger', text: tr('Клуб отклонил заявку.') },
  cancelled: { label: tr('Запись отменена'), tone: 'neutral', text: tr('Заявка была принята, но запись на сбор отменена.') },
};
const UNKNOWN = { label: tr('Статус неизвестен'), tone: 'neutral' as const, text: tr('Обновите приложение или спросите администратора клуба.') };
const day = (d: string | null) => (d ? fmtDate(d) : tr('дата не указана'));

export default function CampApplicationsMine({ onBack, onCamp }: { onBack: () => void; onCamp: () => void }) {
  const { apps, reload } = useCampApplications();
  const back = <BackNav onBack={onBack} managed />;
  if (apps === 'error') return <Failure title={tr('Не удалось загрузить заявки')} text={tr('Нет связи с сервером. Попробуйте еще раз.')} back={back} onRetry={reload} />;
  if (apps === 'loading') return <>{back}<Loading card rows={2} /></>;
  return (
    <main className="page">
      {back}
      <h1>{tr('Заявки на сборы')}</h1>
      {apps.length === 0 ? <EmptyState icon="calendar" title={tr('Заявок на сборы нет')} text={tr('Здесь появятся заявки, которые вы подтвердили в боте.')} /> : apps.map(a => {
        const s = STATES[a.state] ?? UNKNOWN;
        return (
          <section className="ks-card" key={a.id} aria-label={`${a.camp_name}, ${a.child_name}`} style={{ overflowWrap: 'anywhere' }}>
            <h2>{a.camp_name}</h2>
            <p style={{ margin: '4px 0' }}><b>{a.child_name}</b></p>
            <p className="muted" style={{ margin: '4px 0' }}>{day(a.starts_on)} — {day(a.ends_on)} · {a.tariff_name ?? tr('без тарифа')}</p>
            <Pill tone={s.tone}>{s.label}</Pill>
            <p className="muted" style={{ margin: '8px 0 0' }}>{s.text}</p>
            {a.decision_note && <p style={{ margin: '8px 0 0' }}>{tr('Комментарий клуба: {note}', { note: a.decision_note })}</p>}
            {a.state === 'approved' && <button type="button" className="ks-btn secondary" style={{ marginTop: 10 }} onClick={onCamp}>{tr('Открыть сбор')}</button>}
          </section>
        );
      })}
      {apps.length > 0 && <button type="button" className="ks-btn secondary" onClick={reload}>{tr('Обновить')}</button>}
    </main>
  );
}
