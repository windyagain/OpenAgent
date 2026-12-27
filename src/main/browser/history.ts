// 浏览历史：独立 SQLite 文件，与对话库分开，避免和 Agent 事务互相影响。只记录用户标签页。
import { DatabaseSync } from 'node:sqlite'
import type { HistoryEntry } from '../../shared/types'

export class HistoryStore {
  private db: DatabaseSync
  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY,url TEXT UNIQUE,title TEXT,visited TEXT,visits INTEGER DEFAULT 1);`)
  }

  record(url: string, title: string): void {
    if (!/^https?:\/\//.test(url) || url.length > 4000) return
    this.db.prepare(`INSERT INTO history(url,title,visited) VALUES(?,?,datetime('now','localtime'))
      ON CONFLICT(url) DO UPDATE SET visits=visits+1,visited=excluded.visited,title=CASE WHEN excluded.title<>'' THEN excluded.title ELSE title END`).run(url, title.slice(0, 300))
  }

  title(url: string, title: string): void {
    if (title) this.db.prepare('UPDATE history SET title=? WHERE url=?').run(title.slice(0, 300), url)
  }

  search(query: string, limit = 50): HistoryEntry[] {
    const q = '%' + query.trim().replace(/[\\%_]/g, m => '\\' + m) + '%'
    return this.db.prepare(`SELECT id,url,title,visited,visits FROM history WHERE url LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\'
      ORDER BY visited DESC LIMIT ?`).all(q, q, Math.min(200, Math.max(1, limit))) as unknown as HistoryEntry[]
  }

  remove(id: number): void {
    this.db.prepare('DELETE FROM history WHERE id=?').run(id)
  }

  clear(): void {
    this.db.exec('DELETE FROM history')
  }
}
