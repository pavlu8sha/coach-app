import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { ListRow } from '../ui/components';
import { BackNav } from '../ui/nav';
import { Failure } from './Message';

const findings = {
  unlinked: tr('Нет связи с аккаунтом'),
  check_club: tr('Проверьте клуб аккаунта'),
  child: tr('Детский аккаунт'),
  missing_permission: tr('Нет разрешения на группу'),
  missing_trainer: tr('Нет карточки в реестре'),
  inactive: tr('Тренер в архиве'),
  missing_assignment: tr('Нет действующего назначения'),
  matched: tr('Назначение подтверждено'),
};
type Row = { name: string; start: string | null; end: string | null; trainer?: string; finding?: keyof typeof findings };
type Report = { day: string; review: boolean; rows: Row[] };

export default function CoachWorkspace({ audit = false, back }: { audit?: boolean; back?: () => void }) {
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    async function load() {
      const { data, error } = await supabase.rpc('coach_workspace', { p_audit: audit });
      if (!active) return;
      if (error || !data?.day || !Array.isArray(data.rows)) setFailed(true);
      else setReport(data);
    }
    void load().catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [audit, attempt]);

  const Wrap = audit ? 'section' : 'main';
  const rows = report?.rows ?? [];
  const renderRow = (row: Row, i: number) => (
    <ListRow key={i} title={audit ? (row.trainer || tr('Без имени')) + ' · ' + row.name : row.name}
      sub={[...(row.finding ? [findings[row.finding]] : []),
        ...(row.start ? [fmtDate(row.start) + ' — ' + (row.end ? fmtDate(row.end) : tr('Без даты окончания'))] : [])]} />
  );
  const matched = rows.filter(r => r.finding === 'matched');
  return (
    <Wrap className={audit ? undefined : 'page'}>
      {back && <BackNav onBack={back} managed />}
      {audit ? <h2>{tr('Сверка назначений')}</h2> : <h1>{tr('Мои группы')}</h1>}
      {failed ? <Failure embedded title={tr('Не удалось проверить назначения')} text={tr('Попробуйте ещё раз позже.')}
        onRetry={() => { setFailed(false); retry(n => n + 1); }} /> :
        !report ? <p role="status">{tr('Загрузка…')}</p> : <>
          <p className="muted">{tr('Дата проверки')} · {fmtDate(report.day)}</p>
          {audit && <p>{tr('Сравниваем реестр и разрешения на группы. Доступ к журналу может быть шире.')}</p>}
          {!audit && report.review && <p role="status">{tr('Часть назначений требует проверки. Свяжитесь с администратором.')}</p>}
          {!rows.length && <p>{audit ? tr('Нет назначений и разрешений') : tr('Нет подтверждённых групп')}</p>}
          {rows.filter(r => r.finding !== 'matched').map(renderRow)}
          {audit && matched.length > 0 && <details className="ks-card">
            <summary>{tr('Подтверждённые назначения')} · {matched.length}</summary>
            {matched.map(renderRow)}
          </details>}
        </>}
    </Wrap>
  );
}
