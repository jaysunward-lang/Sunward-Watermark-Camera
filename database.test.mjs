import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { connect } from './sqlite-node.mjs';
import {
  initialize, currentTemplate, templates, saveTemplate, addCapture, history, formatStamp,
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
    db.execSync('PRAGMA user_version = 2');
    assert.throws(() => initialize(db), /版本较新/);
    assert.equal(db.getFirstSync('PRAGMA user_version').user_version, 2);
  });
});

test('按设备本地时间补齐日期和时分秒', () => {
  assert.equal(formatStamp(new Date(2026, 0, 2, 3, 4, 5).getTime()), '2026.01.02  03:04:05');
});
