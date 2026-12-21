import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export const STATUSES = ["created", "in_progress", "qa", "deployed"];
export const TYPES = ["story", "bug"];
export const PRIORITIES = ["low", "medium", "high", "critical"];

export function openDb(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      email TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      last_seen TEXT
    );
    CREATE TABLE IF NOT EXISTS stories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'created',
      priority TEXT NOT NULL DEFAULT 'medium',
      assignee TEXT,
      labels TEXT NOT NULL DEFAULT '[]',
      position REAL NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS stories_status ON stories(status, position);
    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
      author TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
      actor TEXT NOT NULL,
      type TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS activity_story ON activity(story_id, id);
    CREATE INDEX IF NOT EXISTS comments_story ON comments(story_id, id);
  `);
  const cols = db.prepare("PRAGMA table_info(stories)").all().map((c) => c.name);
  if (!cols.includes("type")) db.exec("ALTER TABLE stories ADD COLUMN type TEXT NOT NULL DEFAULT 'story'");
  return db;
}

export const nameFromEmail = (email) =>
  email
    .split("@")[0]
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join(" ") || email;
