import { DatabaseSync } from 'node:sqlite';

// The desktop demo and tests use the same queries and migrations as the phone.
export function connect(filename) {
  const db = new DatabaseSync(filename);
  return {
    execSync: (sql) => db.exec(sql),
    runSync: (sql, ...args) => {
      const result = db.prepare(sql).run(...args);
      return { ...result, lastInsertRowId: result.lastInsertRowid };
    },
    getFirstSync: (sql, ...args) => db.prepare(sql).get(...args) ?? null,
    getAllSync: (sql, ...args) => db.prepare(sql).all(...args),
    close: () => db.close(),
  };
}
