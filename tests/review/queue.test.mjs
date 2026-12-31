import test from 'node:test';
import assert from 'node:assert/strict';
import { report, snapshot } from '../../scripts/review/queue.mjs';

function pr(number, values = {}) {
  return { number, headRefName: 'branch-' + number, baseRefName: 'master',
    headRefOid: 'abcdef123', baseRef: {target: {oid: 'base'}}, mergeable: 'MERGEABLE',
    assignees: {nodes: [], totalCount: 0}, author: {login: 'tester'}, changedFiles: 1,
    files: [{filename: 'src/a'}], ...values };
}

test('пустая очередь отличается от ошибки чтения', () => {
  assert.match(report(snapshot(() => [])), /Открыто PR — 0/);
  assert.throws(() => snapshot(() => { throw Error('offline'); }), /offline/);
});
test('общий файл не означает конфликт с базой', () => {
  const text = report([pr(1), pr(2)]);
  assert.match(text, /Общих путей — 1/);
  assert.match(text, /данным GitHub — нет/);
});
test('различает конфликт и неизвестный статус даже без общих файлов', () => {
  const text = report([pr(1,{mergeable:'UNKNOWN'}),pr(2,{mergeable:'CONFLICTING',files:[]})]);
  assert.match(text, /данным GitHub — \[#2\]/);
  assert.match(text, /определил статус — \[#1\]/);
});
test('показывает порядок веток и не связывает одноимённый форк', () => {
  const child = pr(2, {baseRefName:'branch-1'});
  assert.match(report([pr(1),child]), /после \[#1\]/);
  assert.doesNotMatch(report([pr(1,{isCrossRepository:true}),child]), /после/);
});
test('переименование учитывает старый и новый путь', () => {
  const text = report([pr(1),pr(2,{files:[{filename:'b',previous_filename:'src/a'}]}),pr(3,{files:[{filename:'b'}]})]);
  assert.match(text, /Общих путей — 2/);
});
test('два разных имени новой миграции, один номер', () => {
  const text = report([1,2].map(n => pr(n,{files:[{filename:'db/migrations/0481_'+n+'.sql',status:'added'}]})));
  assert.match(text, /новых миграций — 1/);
  assert.match(text, /полная проверка БД/);
});
test('отклоняет пропуски, дубли и потерю старого имени', () => {
  for (const rows of [[],[{filename:'x'},{filename:'x'}],[{filename:'x',status:'renamed'}]]) {
    assert.throws(() => snapshot(() => [pr(1,{changedFiles:Math.max(1,rows.length)})], () => rows), /Неполный/);
  }
});
test('проверяет обе стороны сравнения и закрытие PR', () => {
  for (const list of [[],[pr(1,{headRefOid:'new'})],[pr(1,{baseRef:{target:{oid:'new'}}})]]) {
    let count=0;
    assert.throws(() => snapshot(() => count++ ? list : [pr(1)], () => pr(1).files), /изменилась/);
  }
});
test('назначенный ответственный имеет приоритет перед автором', () => {
  const text = report([pr(1,{assignees:{nodes:[{login:'owner'}],totalCount:1},headRefName:'a|<b>'})]);
  assert.match(text, /owner/);
  assert.doesNotMatch(text, /tester|<b>/);
});
