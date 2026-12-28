import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatDay, serviceDay, validateRecord} from './notebook.ts';

const record={forklift:'0007',serviced_on:'2024-02-29',content:'完成例行保养',remark:''};
test('maintenance defaults to the local calendar day, yesterday crosses month and year boundaries',()=>{
  const now=new Date(2026,0,1,0,1);
  assert.equal(serviceDay(now),'2026-01-01');
  assert.equal(serviceDay(now,-1),'2025-12-31');
  assert.equal(serviceDay(new Date(2024,2,1),-1),'2024-02-29');
});
test('maintenance dates accept keyboard digits and reject invalid or incomplete calendar dates',()=>{
  assert.equal(formatDay('20241201'),'2024-12-01');
  assert.equal(formatDay('2024/02/29'),'2024-02-29');
  for(const serviced_on of ['2025-02-29','2024-04-31','2025-00-12','2026-0','']){
    assert.match(validateRecord({...record,serviced_on}),/日期/);
  }
});
test('forklift ID preserves leading zeros and notes are optional',()=>{
  assert.equal(validateRecord(record),'');
  assert.equal(record.forklift,'0007');
  assert.equal(validateRecord({...record,remark:'已记录',content:'项目一\n项目二'}),'');
  for(const change of [{forklift:'   '},{forklift:'a'.repeat(49)},{content:'\n'},{content:'测'.repeat(1201)},{remark:'a'.repeat(501)}]){
    assert.ok(validateRecord({...record,...change}));
  }
});
