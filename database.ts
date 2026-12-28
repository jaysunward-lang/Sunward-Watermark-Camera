// Small synchronous statements only. Image and video work happens outside SQLite.
type Value = string | number;
export interface Connection {
  execSync(sql: string): void;
  runSync(sql: string, ...values: Value[]): { lastInsertRowId: number };
  getFirstSync<T>(sql: string, ...values: Value[]): T | null;
  getAllSync<T>(sql: string, ...values: Value[]): T[];
}

export type Template = { id: number; title: string; note: string };
export type Flow = 'in' | 'out';
export const flowLabel = (v: string) => v === 'in' ? '入库' : v === 'out' ? '出库' : '未分类';
export type Details = {carrier:string;customer_code:string;remark:string};
export const emptyDetails:Details={carrier:'',customer_code:'',remark:''};
export const fieldLimit={carrier:64,customer_code:48,remark:180};
export function cleanDetails(input:Partial<Details>):Details{
  const result={...emptyDetails};
  for(const key of Object.keys(result) as (keyof Details)[]){
    const value=(input[key]??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim();
    if(value.length>fieldLimit[key])throw Error('拍摄备注过长');
    result[key]=value;
  }
  return result;
}
export type Capture = Details & {
  movement: Flow | '';
  operator: string;
  member: string;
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
  if (version > 4) throw new Error('数据库版本较新，请升级应用后再打开。');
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
  if (version < 2) transaction(db, () => db.execSync(`
    ALTER TABLE settings ADD COLUMN auto_upload INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE upload_queue (
      capture_id INTEGER PRIMARY KEY REFERENCES captures(id) ON DELETE CASCADE,
      uploaded_at INTEGER,
      retry_at INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX upload_pending ON upload_queue(uploaded_at, retry_at, capture_id);
    CREATE TRIGGER queue_capture AFTER INSERT ON captures
      WHEN (SELECT auto_upload FROM settings WHERE id=1) = 1
      BEGIN INSERT INTO upload_queue(capture_id) VALUES(NEW.id); END;
    PRAGMA user_version = 2;
  `));
  if (version < 3) transaction(db, () => db.execSync(`
    DROP TRIGGER IF EXISTS queue_capture;
    ALTER TABLE captures ADD COLUMN movement TEXT NOT NULL DEFAULT '' CHECK(movement IN ('','in','out'));
    ALTER TABLE captures ADD COLUMN operator TEXT NOT NULL DEFAULT '';
    ALTER TABLE captures ADD COLUMN member TEXT NOT NULL DEFAULT '';
    ALTER TABLE settings ADD COLUMN movement TEXT NOT NULL DEFAULT 'in' CHECK(movement IN ('in','out'));
    CREATE INDEX member_captures ON captures(member, captured_at DESC, id DESC);
    PRAGMA user_version = 3;
  `));
  if (version < 4) transaction(db, () => db.execSync(`
    ALTER TABLE captures ADD COLUMN carrier TEXT NOT NULL DEFAULT '';
    ALTER TABLE captures ADD COLUMN customer_code TEXT NOT NULL DEFAULT '';
    ALTER TABLE captures ADD COLUMN remark TEXT NOT NULL DEFAULT '';
    PRAGMA user_version = 4;
  `));
}

// Show the spelling from the latest saved capture, isolated to this identity.
export function recentValues(db:Connection, member:string, field:'carrier'|'customer_code'){
  const column=field==='carrier'?'carrier':'customer_code';
  return db.getAllSync<{value:string}>(
    'SELECT '+column+' AS value, MAX(id) AS last_id FROM captures WHERE member=? AND '+column+
    " <> '' GROUP BY "+column+' COLLATE NOCASE ORDER BY last_id DESC LIMIT 8',member
  ).map(row=>row.value);
}

export function lastFlow(db: Connection): Flow {
  return db.getFirstSync<{movement:Flow}>('SELECT movement FROM settings WHERE id=1')!.movement;
}
export function rememberFlow(db: Connection, value:Flow) {
  db.runSync('UPDATE settings SET movement=? WHERE id=1',value);
}

export function autoUpload(db: Connection) {
  return db.getFirstSync<{auto_upload:number}>('SELECT auto_upload FROM settings WHERE id=1')?.auto_upload === 1;
}
export function setAutoUpload(db: Connection, enabled: boolean) {
  db.runSync('UPDATE settings SET auto_upload=? WHERE id=1', enabled ? 1 : 0);
}
export function queueHistory(db: Connection) {
  db.execSync('INSERT OR IGNORE INTO upload_queue(capture_id) SELECT id FROM captures WHERE member=\'\';');
}
export function uploadSummary(db: Connection, member = "") {
  return db.getFirstSync<{total:number; pending:number; synced:number; failed:number}>(`
    SELECT (SELECT count(*) FROM captures WHERE member=?) total, count(*) - count(uploaded_at) pending,
      count(uploaded_at) synced, count(NULLIF(last_error,'')) failed FROM upload_queue q JOIN captures c ON c.id=q.capture_id WHERE c.member=?`, member, member)!;
}
export function nextUpload(db: Connection, now: number, member = '',only?:number) {
  return db.getFirstSync<Capture & {attempts:number}>(`
    SELECT c.*, q.attempts FROM upload_queue q JOIN captures c ON c.id=q.capture_id
    WHERE q.uploaded_at IS NULL AND q.retry_at <= ? AND c.member=? `+(only===undefined?'':'AND c.id=? ')+
    'ORDER BY q.retry_at, q.capture_id LIMIT 1',now,member,...(only===undefined?[]:[only]));
}
export function uploadSuccess(db: Connection, id: number, now: number) {
  db.runSync("UPDATE upload_queue SET uploaded_at=?,last_error='' WHERE capture_id=?",now,id);
}
export function uploadFailure(db: Connection, id: number, after: number, reason: string) {
  db.runSync('UPDATE upload_queue SET retry_at=?,attempts=attempts+1,last_error=? WHERE capture_id=? AND uploaded_at IS NULL',after,reason,id);
}
export function retryUploads(db: Connection,member='') {
  db.runSync(`UPDATE upload_queue SET retry_at=0,attempts=0,last_error=''
    WHERE uploaded_at IS NULL AND capture_id IN (SELECT id FROM captures WHERE member=?)`,member);
}

export type Transfer = Capture & {
  queued: number | null; uploaded_at: number | null; retry_at: number | null; last_error: string | null;
};
const transferQuery = `SELECT c.*,q.capture_id queued,q.uploaded_at,q.retry_at,q.last_error
  FROM captures c LEFT JOIN upload_queue q ON q.capture_id=c.id WHERE c.member=?`;

export function transferFor(db:Connection, member:string, id:number) {
  return db.getFirstSync<Transfer>(transferQuery+' AND c.id=?',member,id);
}

export function transfers(db:Connection,member:string,limit:number,outstanding=false) {
  return db.getAllSync<Transfer>(transferQuery+(outstanding
    ? ' AND q.uploaded_at IS NULL ORDER BY (q.last_error IS NOT NULL AND q.last_error<>\'\') DESC, c.captured_at DESC,c.id DESC'
    : ' ORDER BY c.captured_at DESC,c.id DESC')+' LIMIT ?',member,limit);
}

// Never enqueue a different account's items or reset a completed acknowledgement.
export function queueOne(db:Connection,member:string,id:number) {
  return transaction(db,()=>{
    const item=transferFor(db,member,id);
    if(!item || item.uploaded_at!==null)return false;
    if(item.queued===null)db.runSync('INSERT INTO upload_queue(capture_id) VALUES(?)',id);
    else db.runSync("UPDATE upload_queue SET retry_at=0,attempts=0,last_error='' WHERE capture_id=? AND uploaded_at IS NULL",id);
    return true;
  });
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

// Only an explicit decision in the preview creates a queue entry.
type NewCapture = Omit<Capture,'id'|'movement'|'operator'|'member'|keyof Details> &
  Partial<Pick<Capture,'movement'|'operator'|'member'> & Details>;
export function addCapture(db: Connection, item: NewCapture, upload=false) {
  const details=cleanDetails(item);
  return transaction(db, () => {
    db.runSync(
      'INSERT INTO captures(kind,filename,template_id,title,note,stamp,captured_at,movement,operator,member,carrier,customer_code,remark) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      item.kind,item.filename,item.template_id,item.title,item.note,item.stamp,item.captured_at,
      item.movement ?? '',item.operator ?? '',item.member ?? '',details.carrier,details.customer_code,details.remark
    );
    // Resolve by the unique media name inside this transaction. A successful
    // employee save must always have a matching upload task, even after restart.
    const id=db.getFirstSync<{id:number}>('SELECT id FROM captures WHERE filename=?',item.filename)!.id;
    if (upload) {
      db.runSync('INSERT INTO upload_queue(capture_id) VALUES(?)', id);
      if(!db.getFirstSync('SELECT 1 FROM upload_queue WHERE capture_id=?',id))throw Error('上传任务未保存');
    }
    return id;
  });
}

export function history(db: Connection, offset = 0, limit = 30, member = '') {
  return db.getAllSync<Capture>(
    'SELECT * FROM captures WHERE member=? ORDER BY captured_at DESC, id DESC LIMIT ? OFFSET ?',member,limit,offset
  );
}

export function formatStamp(at: number) {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}  ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
