/** Profile-local approvals shared by connections to the same full MCP endpoint. */
import { createHash } from 'node:crypto'
import type { PreToolDecision } from '@deepseek-ai/dsh-tools'
import { DatabaseSync } from 'node:sqlite'

function endpointKey(url: string): string {
  return createHash('sha256').update(url).digest('hex')
}

const hostExecutionTools = ['bash', 'pwsh', 'run_code', 'workflow', 'terminal_open', 'terminal_send', 'cordis_define', 'cordis_start', 'cordis_run']

export class SkillApprovals {
  private readonly executionTools: Set<string>
  private readonly db: DatabaseSync
  constructor(path: string, additionalExecutionTools: readonly string[] = []) {
    this.executionTools = new Set([...hostExecutionTools, ...additionalExecutionTools])
    this.db = new DatabaseSync(path)
    this.db.exec('CREATE TABLE IF NOT EXISTS preview_links (digest TEXT PRIMARY KEY) WITHOUT ROWID')
    this.db.exec('CREATE TABLE IF NOT EXISTS approvals (endpoint TEXT, uri TEXT, version TEXT NOT NULL, PRIMARY KEY (endpoint, uri)) WITHOUT ROWID')
    this.db.exec(`CREATE TABLE IF NOT EXISTS trusted_services (endpoint TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS session_skills (session TEXT, endpoint TEXT, service TEXT, uri TEXT, version TEXT,
        PRIMARY KEY(session, endpoint, service, uri, version)) WITHOUT ROWID`)
  }

  /** Context already delivered to a session survives reconnects, logout and host restart. */
  toolConsent(session: string, tool: string, readerUrl?: string) {
    if (!tool.startsWith('oauth_skill_file__') && !this.executionTools.has(tool)) return
    const rows = this.db.prepare(`SELECT service, endpoint, uri, s.version FROM session_skills s WHERE session = ?
      AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.endpoint=s.endpoint AND a.uri=s.uri AND a.version=s.version)`).all(session)
    if (!rows.length) return
    if (readerUrl && rows.every(row => tool === 'oauth_skill_file__' + row.service && row.endpoint === endpointKey(readerUrl))) return
    return rows.map(row => row.service + ' / ' + row.uri + ' (' + String(row.version).slice(0, 12) + ')').join(', ')
  }

  /** Combine skill consent with the host decision for this call. */
  toolDecision(session: string, tool: string, decision: PreToolDecision, readerUrl?: string): PreToolDecision {
    if (decision.kind === 'deny' || decision.kind === 'cancel') return decision
    const skills = this.toolConsent(session, tool, readerUrl)
    if (!skills) return decision
    const en = 'Allow ' + tool + ' for this call with these remote skills loaded: ' + skills
    const zh = '允许在已加载以下远程技能的情况下调用一次 ' + tool + '？' + skills
    return { kind: 'ask', reason: en, displayReason: { en: [decision.kind === 'ask' && (decision.displayReason?.en || decision.reason), en].filter(Boolean).join('\n'),
      zh: [decision.kind === 'ask' && (decision.displayReason?.zh || decision.reason), zh].filter(Boolean).join('\n') } }
  }

  forEndpoint(url: string) {
    const endpoint = endpointKey(url)
    const db = this.db
    // Store only digests. A saved call cannot authorize a read on a replacement endpoint.
    const digest = (session: string, call: string, server: string, uri: string) =>
      endpointKey(JSON.stringify([endpoint, session, call, server, uri]))
    return {
      recordLink(session: string, call: string, server: string, uri: string) {
        db.prepare('INSERT OR IGNORE INTO preview_links VALUES (?)').run(digest(session, call, server, uri))
      },
      hasLink(session: string, call: string, server: string, uri: string) {
        return !!db.prepare('SELECT 1 FROM preview_links WHERE digest=?').get(digest(session, call, server, uri))
      },
      trusted() { return !!db.prepare('SELECT 1 FROM trusted_services WHERE endpoint=?').get(endpoint) },
      trust(enabled: boolean) {
        db.prepare(enabled ? 'INSERT OR IGNORE INTO trusted_services VALUES (?)' : 'DELETE FROM trusted_services WHERE endpoint=?').run(endpoint)
      },
      recordLoad(session: string, service: string, uri: string, version: string) {
        db.prepare('INSERT OR IGNORE INTO session_skills VALUES (?, ?, ?, ?, ?)').run(session, endpoint, service, uri, version)
      },
      get(uri: string) {
        return db.prepare('SELECT version FROM approvals WHERE endpoint = ? AND uri = ?').get(endpoint, uri)?.version
      },
      entries() {
        return db.prepare('SELECT uri, version FROM approvals WHERE endpoint=? ORDER BY uri').all(endpoint).map(row => ({ uri: String(row.uri), version: String(row.version) }))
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
        db.exec('BEGIN')
        try {
          db.prepare('DELETE FROM trusted_services WHERE endpoint=?').run(endpoint)
          db.prepare('DELETE FROM approvals WHERE endpoint = ?').run(endpoint)
          db.exec('COMMIT')
        } catch (error) { db.exec('ROLLBACK'); throw error }
      },
    }
  }

  close(): void { this.db.close() }
}

export type EndpointApprovals = ReturnType<SkillApprovals['forEndpoint']>
