import { tr } from '../i18n';
import { fmtDate } from '../lib/coach';
import { useTestRead, type HistoryRow } from '../lib/testing';
import { SkeletonRows } from '../ui/components';
import './testing.css';

// Independent of attendance and match grades: failure in one source cannot hide the others.
export default function TestHistory({ playerId }: { playerId: string }) {
  const history = useTestRead<HistoryRow[]>('testing_history', { p_player: playerId });
  return <section className="ks-card" aria-label={tr('История тестирований')} style={{ overflowWrap: 'anywhere' }}>
    <h2>{tr('История тестирований')}</h2>
    {history.error ? <><p className="error" role="alert">{history.error}</p><button type="button" className="ks-btn secondary" onClick={history.reload}>{tr('Повторить')}</button></>
      : !history.data ? <div aria-busy="true"><SkeletonRows count={2} avatar={false} /></div>
      : !history.data.length ? <p className="muted">{tr('Опубликованных результатов пока нет.')}</p>
      : <ul className="ks-list" style={{ padding: 0, listStyle: 'none' }}>
        {history.data.map((r, index) => <li key={r.definition_id + ':' + r.test_date + ':' + index} className="test-history-row">
          <span className="muted">{fmtDate(r.test_date)}</span><b>{r.name}: {r.skipped ? tr('Пропуск теста') : `${r.value} ${r.unit}`}</b>
          {r.protocol && <span className="muted test-protocol">{r.protocol}</span>}
        </li>)}
      </ul>}
  </section>;
}
