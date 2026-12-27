// Small synchronous statements only. Image and video work happens outside SQLite.
type Value = string | number;
export interface Connection {
  execSync(sql: string): void;
  runSync(sql: string, ...values: Value[]): { lastInsertRowId: number };
  getFirstSync<T>(sql: string, ...values: Value[]): T | null;
  getAllSync<T>(sql: string, ...values: Value[]): T[];
}

export type Template = { id: number; title: string; note: string };
export type Capture = {
  id: number;
  kind: 'photo' | 'video';
  filename: string;
  template_id: number;
  title: string;
  note: string;
  stamp: string;
  captured_at: number;
};

function transaction<T>(db: Connection, write: () => T): T {
  db.execSync('BEGIN IMMEDIATE');
  try {
    const result = write();
    db.execSync('COMMIT');
    return result;
  } catch (error) {
    db.execSync('ROLLBACK');
    throw error;
  }
}

export function initialize(db: Connection) {
  db.execSync('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
  const version = db.getFirstSync<{ user_version: number }>('PRAGMA user_version')!.user_version;
  if (version > 1) throw new Error('数据库版本较新，请升级应用后再打开。');
  if (version === 0) transaction(db, () => db.execSync(`
    CREATE TABLE templates (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 20),
      note TEXT NOT NULL DEFAULT '' CHECK(length(note) <= 36)
    );
    INSERT INTO templates(title, note) VALUES
      ('Sunward', '现场记录'), ('工作打卡', ''), ('项目巡检', '');
    CREATE TABLE settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      template_id INTEGER NOT NULL REFERENCES templates(id)
    );
    INSERT INTO settings VALUES (1, 1);
    CREATE TABLE captures (
      id INTEGER PRIMARY KEY,
      kind TEXT NOT NULL CHECK(kind IN ('photo', 'video')),
      filename TEXT NOT NULL UNIQUE CHECK(
        filename NOT GLOB '*[^a-zA-Z0-9_.-]*' AND
        ((kind='photo' AND filename GLOB '?*.jpg') OR
         (kind='video' AND filename GLOB '?*.mp4'))
      ),
      template_id INTEGER NOT NULL REFERENCES templates(id),
      title TEXT NOT NULL,
      note TEXT NOT NULL,
      stamp TEXT NOT NULL,
      captured_at INTEGER NOT NULL CHECK(captured_at > 0)
    );
    CREATE INDEX captures_newest ON captures(captured_at DESC, id DESC);
    PRAGMA user_version = 1;
  `));
}

export function templates(db: Connection) {
  return db.getAllSync<Template>('SELECT * FROM templates ORDER BY id');
}

export function currentTemplate(db: Connection) {
  const row = db.getFirstSync<Template>(
    'SELECT t.* FROM templates t JOIN settings s ON t.id = s.template_id WHERE s.id = 1'
  );
  if (!row) throw new Error('找不到当前水印模板');
  return row;
}

export function saveTemplate(db: Connection, input: Template) {
  const title = input.title.trim();
  const note = input.note.trim();
  transaction(db, () => {
    db.runSync('UPDATE templates SET title = ?, note = ? WHERE id = ?', title, note, input.id);
    db.runSync('UPDATE settings SET template_id = ? WHERE id = 1', input.id);
  });
  return currentTemplate(db);
}

export function addCapture(db: Connection, item: Omit<Capture, 'id'>) {
  // Preserve the exact rendered text even if the user edits their template later.
  return db.runSync(
    'INSERT INTO captures(kind, filename, template_id, title, note, stamp, captured_at) VALUES(?,?,?,?,?,?,?)',
    item.kind, item.filename, item.template_id, item.title, item.note, item.stamp, item.captured_at
  ).lastInsertRowId;
}

export function history(db: Connection, offset = 0, limit = 30) {
  return db.getAllSync<Capture>(
    'SELECT * FROM captures ORDER BY captured_at DESC, id DESC LIMIT ? OFFSET ?', limit, offset
  );
}

export function formatStamp(at: number) {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}  ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
