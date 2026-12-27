// SQLite 为事实来源（Node 内置 node:sqlite，无需原生编译）。表结构沿用 OpenAgent Python 版。
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

export type DB = DatabaseSync
export type Row = Record<string, any>

export function openDb(file: string): DB {
  const db = new DatabaseSync(file)
  db.exec(`
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS task_checkpoints(
    user TEXT, sid TEXT, goal TEXT, notes TEXT, completed INTEGER, PRIMARY KEY(user,sid));
  CREATE TABLE IF NOT EXISTS facts(
    id INTEGER PRIMARY KEY,user TEXT,category TEXT,attribute TEXT,scope TEXT,
    value TEXT,source TEXT,vector TEXT,updated TEXT DEFAULT CURRENT_TIMESTAMP,deleted INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS skill_packs(user TEXT,name TEXT,repo TEXT,revision TEXT,docs TEXT,
    installed TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(user,name));
  CREATE TABLE IF NOT EXISTS turns(id INTEGER PRIMARY KEY,user TEXT,sid TEXT,question TEXT,answer TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS traces(turn INTEGER PRIMARY KEY,events TEXT);
  CREATE TABLE IF NOT EXISTS snapshots(turn INTEGER,position INTEGER,image BLOB,PRIMARY KEY(turn,position));
  CREATE TABLE IF NOT EXISTS files(user TEXT,sid TEXT,turn INTEGER,name TEXT,UNIQUE(user,sid,name));
  CREATE TABLE IF NOT EXISTS flower_stock(item TEXT PRIMARY KEY,stock INTEGER);
  CREATE TABLE IF NOT EXISTS quotes(ref TEXT PRIMARY KEY,user TEXT,sid TEXT,turn INTEGER,item TEXT,name TEXT,price INTEGER,
    delivery INTEGER,total INTEGER,address TEXT,deadline TEXT,eta TEXT,expires TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY AUTOINCREMENT,user TEXT,ref TEXT UNIQUE,created TEXT DEFAULT CURRENT_TIMESTAMP);
  `)
  return db
}

export const all = (db: DB, sql: string, ...p: SQLInputValue[]): Row[] => db.prepare(sql).all(...p) as Row[]
export const get = (db: DB, sql: string, ...p: SQLInputValue[]): Row | undefined => db.prepare(sql).get(...p) as Row | undefined
export const run = (db: DB, sql: string, ...p: SQLInputValue[]) => db.prepare(sql).run(...p)

export function inTransaction(db: DB): boolean {
  return db.isTransaction
}
