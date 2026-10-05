import Database from "better-sqlite3";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { runMigrations, type Migration } from "./migrate.js";

const DB_DIR = path.join(process.env.HOME || "~", ".linkedin-mcp");
const DB_PATH = path.join(DB_DIR, "data.db");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(__dirname, "migrations");

let db: Database.Database | null = null;

function loadMigrations(): Migration[] {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  const files = fs.readdirSync(MIGRATIONS_DIR)
    .filter(f => f.endsWith(".sql"))
    .sort();
  return files.map(f => {
    const match = f.match(/^(\d+)_/);
    if (!match) throw new Error(`Bad migration filename: ${f}`);
    return {
      version: parseInt(match[1], 10),
      sql: fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf-8"),
    };
  });
}

export function initDb(dbPath?: string): void {
  const targetPath = dbPath || DB_PATH;

  if (targetPath !== ":memory:") {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }

  db = new Database(targetPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  runMigrations(db, loadMigrations());
}

export function getDb(): Database.Database {
  if (!db) throw new Error("Database not initialized. Call initDb() first.");
  return db;
}

export function closeDb(): void {
  if (db) { db.close(); db = null; }
}

export function isDbHealthy(): boolean {
  try {
    if (!db) return false;
    db.prepare("SELECT 1").get();
    return true;
  } catch { return false; }
}
