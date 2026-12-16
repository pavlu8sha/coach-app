// Синтетические контрольные примеры макета. node --test demo.test.mjs
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

function model() {
  const html = readFileSync(new URL('./demo.html', import.meta.url), 'utf8');
  const code = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const ctx = vm.createContext({ document: { getElementById: () => ({}) } });
  return vm.runInContext(code + `
    state.scores = {};
    for (const p of state.people) p.here.fill(true);
    ({state, daily, result, ranking, key, eligible, at})
  `, ctx);
}

test('Разное число тренеров не меняет вес дня. Повтор заменяет свою оценку', () => {
  const {state, key, result} = model();
  state.scores[key(0,0,0,0)] = 4;
  state.scores[key(0,0,0,0)] = 5;
  state.scores[key(0,0,0,1)] = 3;
  state.scores[key(0,1,0,0)] = 2;
  const r = result(state,0,0);
  assert.equal(r.count,2);
  assert.equal(r.value,3);
  assert.equal(r.ok,false);
});

test('Нечетные периоды, пропуск, восстановление и пустое значение', () => {
  const {state,key,result} = model();
  assert.equal(result(state,0,0).value,null);
  for (let n=1;n<=8;n++) {
    state.people[0].here = Array.from({length:8},(_,i)=>i<n);
    state.scores={};
    const need=Math.ceil(n/2);
    for(let d=0;d<need-1;d++)state.scores[key(0,d,0,0)]=5;
    assert.equal(result(state,0,0).ok,false);
    state.scores[key(0,need-1,0,0)]=4;
    assert.equal(result(state,0,0).ok,true);
  }
  state.people[0].here[0]=false;
  assert.equal(result(state,0,0).count,3);
  state.people[0].here[0]=true;
  assert.equal(result(state,0,0).count,4);
});

test('Победы нескольких авторов, ничья и пропуск места', () => {
  const {state,key,ranking} = model();
  for (const i of [0,1,2]) for(const a of [0,1])state.scores[key(3,0,i,a)]=1;
  for (const i of [0,1])state.scores[key(3,1,i,0)]=1;
  const rows=ranking(state,3);
  assert.deepEqual(Array.from(rows.slice(0,3),x=>x.rank),[1,1,3]);
  assert.equal(rows[0].value,2);
  assert.equal(rows[3].rank,undefined);
});

test('Перевод с даты, комната без жильцов и независимость от посещаемости', () => {
  const {state,key,result} = model();
  state.people[0].group[3]=1;
  state.scores[key(2,2,0,0)]=5;
  state.scores[key(2,3,0,0)]=1;
  assert.equal(result(state,2,0).total,3);
  assert.equal(result(state,2,0).value,5);
  state.people[0].room[4]=2;
  state.people[1].room[3]=2;
  state.people[0].here.fill(false);
  state.scores[key(4,3,0,0)]=5;
  assert.equal(result(state,4,0).total,4);
  assert.equal(result(state,4,0).value,5);
  assert.equal(result(state,0,0).value,null);
});
