import { tr } from '../i18n';
import { fmtDate } from '../lib/coach';
import { useTestRead, type HistoryRow } from '../lib/testing';
import { SkeletonRows } from '../ui/components';
import './testing.css';

// Keep incompatible definitions apart even if a malformed response reuses the same ID.
// Latest dates first; preserve the server's relative ordering for measurements on the same day.
function groupHistory(rows: HistoryRow[]) {
  const groups = new Map<string, { key: string; definition: HistoryRow; rows: HistoryRow[] }>();
  for (const row of [...rows].sort((a, b) => b.test_date.localeCompare(a.test_date))) {
    const key = JSON.stringify([row.definition_id, row.name, row.unit, row.protocol]);
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { key, definition: row, rows: [row] });
  }
  return [...groups.values()];
}

// Independent of attendance and match grades: failure in one source cannot hide the others.
export default function TestHistory({ playerId }: { playerId: string }) {
  const history = useTestRead<HistoryRow[]>('testing_history', { p_player: playerId });
  return <section className="ks-card" aria-label={tr('История тестирований')} style={{ overflowWrap: 'anywhere' }}>
    <h2>{tr('История тестирований')}</h2>
    {history.error ? <><p className="error" role="alert">{history.error}</p><button type="button" className="ks-btn secondary" onClick={history.reload}>{tr('Повторить')}</button></>
      : !history.data ? <div aria-busy="true"><SkeletonRows count={2} avatar={false} /></div>
      : !history.data.length ? <p className="muted">{tr('Опубликованных результатов пока нет.')}</p>
      : <div>
        {groupHistory(history.data).map(({ key, definition, rows }) => <section key={key} className="test-history-group">
          <h3>{definition.name} · {definition.unit}</h3>
          {definition.protocol && <p className="muted test-protocol">{definition.protocol}</p>}
          <ul className="ks-list test-history-results">
            {rows.map((r, index) => <li key={r.test_date + ':' + index} className="test-history-row">
              <span className="muted">{fmtDate(r.test_date)}</span>
              <b>{r.skipped ? tr('Пропуск теста') : r.value == null ? tr('Нет результата') : `${r.value} ${r.unit}`}</b>
            </li>)}
          </ul>
        </section>)}
      </div>}
  </section>;
}
