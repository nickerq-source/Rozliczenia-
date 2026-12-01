/* eslint-disable @typescript-eslint/no-require-imports */
require('./helpers/register-ts.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { nominalWorkdays } = require('../src/lib/leave-calendar.ts');
const { rafalLeaveView, leaveBalance, plannedLeavePay, emptyLeaveBook, validLeaveBook } = require('../src/lib/rafal-leave.ts');
const { prepareWorkspaceSave } = require('../src/lib/workspace-save.ts');
const day = (date, status='urlop') => ({date, status, courses:0, leaveNet:null, ordersNet:null, note:''});
const data = () => ({miesiace:{11:{rafal:{days:[day('2026-11-03')]}},12:{rafal:{days:[day('2026-12-01'),day('2026-12-02','wolne')]}}}});

test('Polish monthly norm preserves all 2026 rates and accounts for moving holidays and Saturdays in 2027', () => {
  assert.deepEqual(Array.from({length:12},(_,i)=>nominalWorkdays(2026,i+1)),[20,20,22,21,20,21,23,20,22,22,20,20]);
  assert.equal(nominalWorkdays(2027,1),19);
  assert.equal(nominalWorkdays(2027,3),22);
  assert.equal(nominalWorkdays(2027,5),18);
  assert.equal(nominalWorkdays(2027,12),21); // 23 weekdays minus Friday 24 and Saturday 25 December.
});
test('subsequent employment from November: two possible pools, only own leave up to period; edit restores day', () => {
  const ws = data();
  ws.miesiace[11].dni = {'2026-11-04':{dayType:'urlop'}};
  let view = rafalLeaveView(ws);
  assert.deepEqual(leaveBalance(view,'2026-11'),{low:3, high:4, monthDays:1});
  assert.deepEqual(leaveBalance(view,'2026-12'),{low:2, high:3, monthDays:1});
  ws.miesiace[11].rafal.days[0].status = 'praca';
  view = rafalLeaveView(ws);
  assert.deepEqual(leaveBalance(view,'2026-12'),{low:3, high:4, monthDays:1});
  assert.deepEqual(Object.keys(view).sort(), ['book','counts','referenceNet']);
});
test('confirmed opening, carryover, correction and next-year plans never change actual 2026 payout', () => {
  const ws = data();
  ws.rafalLeave={annual:26,opening:3,future:{'2027-01':{days:[5],net:3800},'2027-02':{days:[1,2],net:null}}};
  const view=rafalLeaveView(ws);
  assert.deepEqual(leaveBalance(view,'2026-12'),{low:1,high:1,monthDays:1});
  assert.deepEqual(leaveBalance(view,'2027-01'),{low:26,high:26,monthDays:1});
  assert.deepEqual(leaveBalance(view,'2027-02'),{low:24,high:24,monthDays:2});
  assert.deepEqual(plannedLeavePay(view,'2027-01'),{nominal:19,net:3800,rate:200,total:200});
  assert.equal(plannedLeavePay(view,'2027-02').total,360.59);
  ws.rafalLeave.opening=0;
  assert.equal(leaveBalance(rafalLeaveView(ws),'2026-12').low,-2);
});
test('old client cannot erase leave settings; invalid annual quota, duplicate day and period rejected on save', () => {
  const ws={miesiace:{},rafalLeave:{...emptyLeaveBook(),annual:20,opening:0}};
  assert.deepEqual(prepareWorkspaceSave(ws,{miesiace:{}}).rafalLeave,ws.rafalLeave);
  for(const extra of [{annual:23},{opening:-1},{future:{'2026-12':{days:[3],net:0}}},{future:{'2027-02':{days:[29],net:null}}},{future:{'2027-05':{days:[3,3],net:null}}}])
    assert.throws(()=>prepareWorkspaceSave(ws,{...ws,rafalLeave:{...ws.rafalLeave,...extra}}),/urlopu/);
  assert.ok(validLeaveBook({...ws.rafalLeave,future:{'2028-02':{days:[29],net:null}}}));
});
