import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Execute real SQLite, including constraints, transactions and RETURNING, without dependencies.
const PYTHON = `
import sqlite3,json,sys
connection=sqlite3.connect(sys.argv[1])
connection.row_factory=sqlite3.Row
connection.execute('PRAGMA foreign_keys = ON')
request=json.load(sys.stdin)
result=[]
try:
 for item in request:
  before=connection.total_changes
  if item.get('script'):
   connection.executescript(item['sql']); rows=[]
  else:
   cursor=connection.execute(item['sql'],item.get('values',[]))
   rows=[dict(row) for row in cursor.fetchall()] if cursor.description else []
  result.append({'results':rows,'success':True,'meta':{'changes':connection.total_changes-before}})
 connection.commit()
 print(json.dumps(result))
finally:
 connection.close()
`;

export function createD1() {
  const dir = mkdtempSync(join(tmpdir(), 'freemail-test-'));
  const file = join(dir, 'database.sqlite');
  const execute = statements => JSON.parse(execFileSync('python3', ['-c', PYTHON, file], { input: JSON.stringify(statements), encoding: 'utf8' }));
  return {
    prepare(sql) {
      return {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        async all() { return execute([this])[0]; },
        async first() { return (await this.all()).results[0] || null; },
        async run() { return this.all(); }
      };
    },
    async batch(statements) { return execute(statements); },
    async exec(sql) { return execute([{ sql, script: true }])[0]; },
    close() { rmSync(dir, { recursive: true, force: true }); }
  };
}
