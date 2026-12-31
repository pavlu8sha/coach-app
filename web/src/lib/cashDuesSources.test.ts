import { expect, it } from 'vitest';
import { completeDuesRows, validCashPayMode } from './cashDuesData';
import { dueSubtotal } from './cashDuesCalculation';

const valid = (r: Record<string, unknown>) => typeof r.id === 'string' && typeof r.amount === 'number' && Number.isFinite(r.amount);

it('a counted empty set is distinct from an unavailable or truncated ledger', () => {
  expect(completeDuesRows({ data: [], error: null, count: 0 }, valid)).toEqual([]);
  const data = [{ id: 'p', amount: 15 }];
  expect(completeDuesRows({ data, error: null, count: 1 }, valid)).toEqual(data);
  expect(completeDuesRows({ data, error: null, count: 2 }, valid)).toBeNull();
  expect(completeDuesRows({ data, error: null, count: null }, valid)).toBeNull();
  expect(completeDuesRows({ data: null, error: null, count: 0 }, valid)).toBeNull();
  expect(completeDuesRows({ data, error: {message:'synthetic'}, count: 1 }, valid)).toBeNull();
});

it('malformed rows and duplicate obligations never become payable', () => {
  expect(completeDuesRows({ data: [{id:'p',amount:NaN}],error:null,count:1 }, valid)).toBeNull();
  const dup = [{id:'p',amount:15},{id:'p',amount:15}];
  expect(completeDuesRows({data:dup,error:null,count:2},valid,r=>String(r.id))).toBeNull();
});

it('a known positive subset is not a confirmed full total and an advance is not debt', () => {
  const rows = [{ due:165,paid:100 }, {due:165,paid:0,advance:true}];
  expect(dueSubtotal(rows,false,[])).toBe(65);
  expect(dueSubtotal(rows,false,['visits'])).toBeNull();
  expect(dueSubtotal(rows,true,[])).toBeNull();
  expect(dueSubtotal([],false,[])).toBe(0);
  expect(dueSubtotal([],false,['visits'])).toBeNull();
});

it('validates the exact current and legacy payment-mode constraints without guessing', () => {
  expect(validCashPayMode({pay_mode:'subscription',pay_mode_from:null,pay_mode_until:null})).toBe(true);
  expect(validCashPayMode({pay_mode:'per_visit',pay_mode_from:'2026-12-01',pay_mode_until:null})).toBe(true);
  expect(validCashPayMode({pay_mode:'subscription',pay_mode_from:'2026-11-01',pay_mode_until:'2026-12-01'})).toBe(true);
  for (const value of [null, {}, {pay_mode:null,pay_mode_from:null,pay_mode_until:null},
    {pay_mode:'per_visit',pay_mode_from:'2026-02-30',pay_mode_until:null},
    {pay_mode:'per_visit',pay_mode_from:null,pay_mode_until:null},
    {pay_mode:'subscription',pay_mode_from:'2026-12-01',pay_mode_until:'2026-11-01'},
    {pay_mode:'subscription',pay_mode_from:'2026-12-01',pay_mode_until:null}]) {
    expect(validCashPayMode(value)).toBe(false);
  }
  expect(validCashPayMode({pay_mode:'subscription',pay_mode_from:null},true)).toBe(true);
  expect(validCashPayMode({pay_mode:'per_visit',pay_mode_from:'2026-12-01'},true)).toBe(true);
  expect(validCashPayMode({pay_mode:'subscription',pay_mode_from:'2026-12-01'},true)).toBe(false);
});
