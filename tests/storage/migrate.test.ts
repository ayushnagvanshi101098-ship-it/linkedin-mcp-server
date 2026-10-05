import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import { runMigrations } from "../../src/storage/migrate.js";

describe("migration runner", () => {
  let db: Database.Database;

  beforeEach(() => { db = new Database(":memory:"); });
  afterEach(() => { db.close(); });

  it("creates schema_migrations table on first run", () => {
    runMigrations(db, []);
    const row = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'"
    ).get();
    expect(row).toBeTruthy();
  });

  it("applies a migration and records version", () => {
    runMigrations(db, [
      { version: 1, sql: "CREATE TABLE foo (id INTEGER);" },
    ]);
    const applied = db.prepare(
      "SELECT version FROM schema_migrations"
    ).all() as { version: number }[];
    expect(applied).toEqual([{ version: 1 }]);
    const fooExists = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='foo'"
    ).get();
    expect(fooExists).toBeTruthy();
  });

  it("skips already-applied migrations", () => {
    runMigrations(db, [{ version: 1, sql: "CREATE TABLE foo (id INTEGER);" }]);
    expect(() =>
      runMigrations(db, [{ version: 1, sql: "CREATE TABLE foo (id INTEGER);" }])
    ).not.toThrow();
  });

  it("applies migrations in version order", () => {
    runMigrations(db, [
      { version: 2, sql: "CREATE TABLE b (id INTEGER);" },
      { version: 1, sql: "CREATE TABLE a (id INTEGER);" },
    ]);
    const applied = db.prepare(
      "SELECT version FROM schema_migrations ORDER BY version"
    ).all() as { version: number }[];
    expect(applied.map(r => r.version)).toEqual([1, 2]);
  });
});
