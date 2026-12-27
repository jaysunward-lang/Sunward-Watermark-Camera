import { connect } from './sqlite-node.mjs';
import { initialize, currentTemplate, addCapture, history, formatStamp } from './database.ts';

const db = connect('sunward-demo.sqlite');
try {
  initialize(db);
  const t = currentTemplate(db);
  const now = Date.now();
  for (const kind of ['photo', 'video']) {
    addCapture(db, {
      kind, filename: `demo-${now}.${kind === 'photo' ? 'jpg' : 'mp4'}`,
      title: t.title, note: t.note, template_id: t.id,
      stamp: formatStamp(now), captured_at: now,
    });
  }
  console.log('sunward-demo.sqlite · 最近的 6 条演示记录（仅元数据）');
  console.table(history(db, 0, 6));
} finally {
  db.close();
}
