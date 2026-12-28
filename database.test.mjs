import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { connect } from './sqlite-node.mjs';
import {
  initialize, lastFlow, rememberFlow, currentTemplate, templates, saveTemplate, addCapture, history, formatStamp,
  autoUpload, setAutoUpload, queueHistory, uploadSummary, nextUpload, uploadSuccess, uploadFailure, retryUploads,
  transferFor, transfers, queueOne, recentValues,
} from './database.ts';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sunward-test-'));
  const path = join(dir, 'camera.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return (work) => {
    const db = connect(path);
    try {
      initialize(db);
      work(db);
    } finally {
      db.close();
    }
  };
}

const photo = {
  kind: 'photo', filename: 'a.jpg', template_id: 1, title: 'Sunward', note: '现场记录',
  stamp: '2026.01.01  12:00:00', captured_at: 1767268800000,
};

test('首次建库，关闭并重新打开后保留选项和中文内容', (t) => {
  const run = fixture(t);
  const custom = { id: 2, title: "O'Brien 的相机", note: "仓库 A'); DROP TABLE captures;--" };
  run((db) => {
    assert.equal(templates(db).length, 3);
    saveTemplate(db, custom);
  });
  run((db) => {
    assert.deepEqual({ ...currentTemplate(db) }, custom);
    assert.equal(templates(db).length, 3);
    assert.equal(history(db).length, 0);
    assert.equal(db.getFirstSync('PRAGMA integrity_check').integrity_check, 'ok');
  });
});

test('照片和视频按时间倒序分页，保留原水印', (t) => {
  const run = fixture(t);
  run((db) => {
    addCapture(db, photo);
    addCapture(db, { ...photo, filename: 'b.mp4', kind: 'video' });
    addCapture(db, { ...photo, filename: 'older.jpg', captured_at: photo.captured_at - 1 });
    saveTemplate(db, { id: 1, title: '新标题', note: '' });
  });
  run((db) => {
    assert.deepEqual(history(db, 0, 2).map(row => row.filename), ['b.mp4', 'a.jpg']);
    assert.equal(history(db, 2)[0].filename, 'older.jpg');
    assert.equal(history(db)[0].title, 'Sunward');
    assert.equal(currentTemplate(db).title, '新标题');
  });
});

test('文件名、类型、重复文件和外键检查', (t) => {
  fixture(t)((db) => {
    addCapture(db, photo);
    for (const invalid of [{}, { filename: '../a.jpg' }, { kind: 'video', filename: 'b.jpg' },
      { kind: 'raw', filename: 'b.raw' }, { filename: 'b.jpg', template_id: 99 }]) {
      assert.throws(() => addCapture(db, { ...photo, ...invalid }));
    }
    assert.equal(history(db).length, 1);
  });
});

test('模板更新的第二条语句出错时，事务全部回滚', (t) => {
  fixture(t)((db) => {
    const original = templates(db)[1];
    db.execSync("CREATE TRIGGER fail BEFORE UPDATE ON settings BEGIN SELECT RAISE(ABORT, 'test'); END");
    assert.throws(() => saveTemplate(db, { ...original, title: '不会写入' }), /test/);
    assert.deepEqual(templates(db)[1], original);
    assert.equal(currentTemplate(db).id, 1);
  });
});

test('拒绝覆盖版本较新的数据库', (t) => {
  fixture(t)((db) => {
    db.execSync('PRAGMA user_version = 5');
    assert.throws(() => initialize(db), /版本较新/);
    assert.equal(db.getFirstSync('PRAGMA user_version').user_version, 5);
  });
});

test('确认上传后失败可续传，补传不重复', (t) => {
  const reopen = fixture(t);
  reopen(db => {
    addCapture(db, photo);
    assert.equal(autoUpload(db), false);
    setAutoUpload(db, true);
    const id=addCapture(db, {...photo,kind:'video',filename:'v.mp4'},true);
    assert.equal(nextUpload(db,1).id,id);
    uploadFailure(db,id,5000,'断网');
    assert.equal(nextUpload(db,3000),null);
    assert.equal(uploadSummary(db).failed,1);
  });
  reopen(db => {
    assert.ok(autoUpload(db));
    retryUploads(db);
    uploadSuccess(db,nextUpload(db,1).id,100);
    queueHistory(db); queueHistory(db);
    assert.deepEqual({...uploadSummary(db)}, {total:2,pending:1,synced:1,failed:0});
    assert.equal(nextUpload(db,1).filename,photo.filename);
    setAutoUpload(db,false);
    addCapture(db,{...photo,filename:'private.jpg'});
    assert.equal(uploadSummary(db).pending,1);
  });
});

test('按设备本地时间补齐日期和时分秒', () => {
  assert.equal(formatStamp(new Date(2026, 0, 2, 3, 4, 5).getTime()), '2026.01.02  03:04:05');
});

test('邀请码登记的旧视频可以单独补传，不会提交同机其他作品',t=>{
  const run=fixture(t);
  const video={...photo,kind:'video',filename:'video.mp4',member:'a',operator:'A',movement:'out'};
  let id;
  run(db=>{
    id=addCapture(db,video);
    addCapture(db,{...video,filename:'second.mp4'});
    addCapture(db,{...video,filename:'other.mp4',member:'b'});
    assert.equal(transferFor(db,'a',id).queued,null);
    assert.equal(transferFor(db,'b',id),null);
    assert.equal(queueOne(db,'b',id),false);
    assert.equal(queueOne(db,'',id),false);
    assert.equal(nextUpload(db,10,'a'),null);
  });
  run(db=>{
    assert.equal(queueOne(db,'a',id),true);
    queueOne(db,'a',id);
    assert.equal(nextUpload(db,10,'a',id).filename,'video.mp4');
    assert.equal(uploadSummary(db,'a').pending,1);
    assert.equal(uploadSummary(db,'b').pending,0);
    uploadFailure(db,id,300,'网络中断');
    retryUploads(db,'b');
    assert.equal(nextUpload(db,10,'a'),null);
  });
  run(db=>{
    const rows=transfers(db,'a',4,true);
    assert.equal(rows.length,2);
    assert.equal(rows[0].last_error,'网络中断');
    assert.equal(rows[1].queued,null);
    assert.equal(queueOne(db,'a',id),true);
    assert.equal(transferFor(db,'a',id).last_error,'');
    uploadSuccess(db,id,510);
    assert.equal(queueOne(db,'a',id),false);
    assert.equal(transferFor(db,'a',id).uploaded_at,510);
    assert.equal(transfers(db,'a',4,true).length,1);
    assert.deepEqual({...uploadSummary(db,'a')},{total:2,pending:0,synced:1,failed:0});
  });
});

test('保存时若未生成上传任务则回滚，避免视频误报保存成功',t=>{
  fixture(t)(db=>{
    db.execSync('CREATE TRIGGER prevent_queue BEFORE INSERT ON upload_queue BEGIN SELECT RAISE(IGNORE); END;');
    assert.throws(()=>addCapture(db,{...photo,kind:'video',filename:'test.mp4',member:'abc'},true),/上传任务未保存/);
    assert.equal(history(db,0,30,'abc').length,0);
  });
});

test('从现有版本升级保留旧照片，且未经配对不入队', (t) => {
  const run = fixture(t);
  run(db => {
    addCapture(db,photo);
    db.execSync(dropDetails+'DROP INDEX member_captures; ALTER TABLE captures DROP COLUMN movement; ALTER TABLE captures DROP COLUMN operator; ALTER TABLE captures DROP COLUMN member; ALTER TABLE settings DROP COLUMN movement; DROP TABLE upload_queue; ALTER TABLE settings DROP COLUMN auto_upload; PRAGMA user_version=1;');
  });
  run(db => {
    assert.equal(history(db)[0].filename,photo.filename);
    assert.equal(uploadSummary(db).pending,0);
    assert.equal(autoUpload(db),false);
    assert.equal(db.getFirstSync('PRAGMA user_version').user_version,4);
  });
});

test('旧版自动开关无法让未确认作品入队，员工互相隔离，重启保留出库',t=>{
  const run=fixture(t);
  run(db=>{
    assert.equal(lastFlow(db),'in');
    rememberFlow(db,'out');
    setAutoUpload(db,true);
    addCapture(db,photo);
    assert.equal(nextUpload(db,10),null);
    assert.throws(()=>addCapture(db,{...photo,filename:'bad.jpg',movement:'wrong'},true));
    addCapture(db,{...photo,filename:'team.jpg',member:'staff1',operator:'小张',movement:'out'},true);
    assert.equal(nextUpload(db,10,'staff2'),null);
    assert.equal(history(db).length,1);
    assert.equal(uploadSummary(db).pending,0);
    assert.equal(uploadSummary(db,'staff1').pending,1);
  });
  run(db=>{
    assert.equal(lastFlow(db),'out');
    assert.equal(nextUpload(db,10,'staff1').operator,'小张');
    assert.equal(history(db,0,30,'staff1')[0].movement,'out');
    assert.equal(nextUpload(db,10),null);
  });
});
test('从 0.2.0 升级保留待传任务，移除自动入队触发器', t=>{
  const run=fixture(t);
  run(db=>{
    setAutoUpload(db,true);
    addCapture(db,photo,true);
    db.execSync(dropDetails+`DROP INDEX member_captures; ALTER TABLE captures DROP COLUMN movement;
      ALTER TABLE captures DROP COLUMN operator; ALTER TABLE captures DROP COLUMN member;
      ALTER TABLE settings DROP COLUMN movement;
      CREATE TRIGGER queue_capture AFTER INSERT ON captures
        WHEN (SELECT auto_upload FROM settings WHERE id=1) = 1
        BEGIN INSERT INTO upload_queue(capture_id) VALUES(NEW.id); END;
      PRAGMA user_version=2;`);
  });
  run(db=>{
    addCapture(db,{...photo,filename:'private.jpg'});
    assert.equal(uploadSummary(db).pending,1);
    assert.equal(nextUpload(db,1).movement,'');
    assert.equal(history(db).length,2);
  });
});
const dropDetails='ALTER TABLE captures DROP COLUMN carrier; ALTER TABLE captures DROP COLUMN customer_code; ALTER TABLE captures DROP COLUMN remark;';
test('v3 升级只增加空字段，原水印、队列与上传确认保持不变', t=>{
  const run=fixture(t);
  run(db=>{
    const done=addCapture(db,photo,true);
    uploadSuccess(db,done,1234);
    addCapture(db,{...photo,filename:'b.mp4',kind:'video'},true);
    db.execSync(dropDetails+'PRAGMA user_version=3;');
  });
  run(db=>{
    assert.equal(history(db)[0].note,photo.note);
    assert.equal(nextUpload(db,1).filename,'b.mp4');
    assert.equal(nextUpload(db,1).carrier,'');
    assert.equal(transferFor(db,'',1).uploaded_at,1234);
    assert.deepEqual(recentValues(db,'','customer_code'),[]);
  });
});
test('承运商、客户代码和拍后备注按身份保留，支持最近值、去重及前导零',t=>{
  const run=fixture(t);
  run(db=>{
    addCapture(db,{...photo,member:'m',carrier:' UPS ',customer_code:' 00071 ',remark:' A\n1 '},true);
    addCapture(db,{...photo,filename:'b.mp4',kind:'video',member:'m',carrier:'Test',customer_code:'NY-5'});
    addCapture(db,{...photo,filename:'c.jpg',member:'m',carrier:'ups',customer_code:'00071'});
    addCapture(db,{...photo,filename:'d.jpg',member:'n',carrier:'Other'});
    assert.throws(()=>addCapture(db,{...photo,filename:'long.jpg',carrier:'a'.repeat(65)}));
  });
  run(db=>{
    const row=nextUpload(db,1,'m');
    assert.deepEqual([row.carrier,row.customer_code,row.remark,row.note],['UPS','00071','A 1',photo.note]);
    assert.deepEqual(recentValues(db,'m','carrier'),['ups','Test']);
    assert.deepEqual(recentValues(db,'m','customer_code'),['00071','NY-5']);
    assert.deepEqual(recentValues(db,'n','carrier'),['Other']);
    assert.deepEqual(recentValues(db,'','carrier'),[]);
  });
});
