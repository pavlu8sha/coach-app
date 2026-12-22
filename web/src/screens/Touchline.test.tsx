import { expect, it } from 'vitest';
import { readOutline } from './Touchline';
const slot = {name:'U9',day:'2026-12-10',time:'09:00',total:10};
const plan = {format:'touchline.plan/1',team:'U9',date:slot.day,time:slot.time,players:10,title:'Pass',blocks:[{name:'Pass',rules:'Play',min:10}]};
it('accepts matching plans only', () => {
  expect(readOutline(JSON.stringify(plan),slot)).toEqual(plan);
  for (const change of [{team:'U10'},{players:9},{time:'10:00'},{date:''},{blocks:[null]},{format:''}])
    expect(() => readOutline(JSON.stringify({...plan,...change}),slot)).toThrow();
});
