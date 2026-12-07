/** Profile-local approvals shared by connections to the same full MCP endpoint. */
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

export class SkillApprovals {
  private readonly db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec('CREATE TABLE IF NOT EXISTS approvals (endpoint TEXT, uri TEXT, version TEXT NOT NULL, PRIMARY KEY (endpoint, uri)) WITHOUT ROWID')
  }

  forEndpoint(url: string) {
    const endpoint = createHash('sha256').update(url).digest('hex')
    const db = this.db
    return {
      get(uri: string) {
        return db.prepare('SELECT version FROM approvals WHERE endpoint = ? AND uri = ?').get(endpoint, uri)?.version
      },
      keys() {
        return db.prepare('SELECT uri FROM approvals WHERE endpoint = ?').all(endpoint).map(row => String(row.uri))
      },
      set(uri: string, version: string) {
        db.prepare('INSERT OR REPLACE INTO approvals (endpoint, uri, version) VALUES (?, ?, ?)').run(endpoint, uri, version)
      },
      delete(uri: string) {
        db.prepare('DELETE FROM approvals WHERE endpoint = ? AND uri = ?').run(endpoint, uri)
      },
      clear() {
        db.prepare('DELETE FROM approvals WHERE endpoint = ?').run(endpoint)
      },
    }
  }

  close(): void { this.db.close() }
}

export type EndpointApprovals = ReturnType<SkillApprovals['forEndpoint']>
