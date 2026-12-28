import { readdirSync, readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "@protocol/db";
import type { DB } from "../src/context.ts";

type Stmt = {
  run(...a: unknown[]): { changes: number | bigint };
  all(...a: unknown[]): Record<string, unknown>[];
  get(...a: unknown[]): unknown;
  columns(): { name: string }[];
  setReturnArrays?(on: boolean): void;
};
export type RawDb = { exec(sql: string): void; prepare(sql: string): Stmt; function(name: string, fn: () => number): void };
const { DatabaseSync } = (await import("node:" + "sqlite")) as { DatabaseSync: new (path: string) => RawDb };

const D1_MAX_PARAMS = 100;
const D1_MAX_SQL_BYTES = 100_000;
const D1_MAX_VALUE_BYTES = 2_000_000;
const bytes = (x: string) => Buffer.byteLength(x, "utf8");

export type Ran = { sql: string; params: unknown[] };

type Hook = (() => Promise<void> | void) | null | undefined;
type BatchHook = ((statements: readonly string[]) => Promise<void> | void) | null | undefined;
export type StandInHooks = {
  beforeBatch?: BatchHook;
  beforeAnyBatch?: Hook;
  afterBatch?: Hook;
  beforeRead?: ((sql: string) => void) | null;
  batches: number;
};

class StandInStatement {
  constructor(
    private readonly sqlite: RawDb,
    readonly sql: string,
    private readonly hooks: StandInHooks,
    private readonly params: unknown[] = [],
    private readonly ran?: Ran[],
  ) {}
  bind(...params: unknown[]) {
    if (params.length > D1_MAX_PARAMS) throw new Error(`D1_ERROR: too many SQL variables (${params.length})`);
    const big = params.find((p) => typeof p === "string" && bytes(p) > D1_MAX_VALUE_BYTES) as string | undefined;
    if (big !== undefined) throw new Error(`D1_ERROR: string or blob too big (${bytes(big)} bytes)`);
    return new StandInStatement(this.sqlite, this.sql, this.hooks, params, this.ran);
  }
  private read() {
    this.ran?.push({ sql: this.sql, params: this.params });
    return this.sqlite.prepare(this.sql);
  }
  rows() {
    return this.read().all(...this.params);
  }
  private refuseColumnsThatWouldCollapse() {
    const names = this.sqlite
      .prepare(this.sql)
      .columns()
      .map((column) => column.name);
    const twice = names.find((name, i) => names.indexOf(name) !== i);
    if (twice !== undefined)
      throw new Error(`a batch answers rows as objects, so two columns named ${twice} would become one: ${this.sql}`);
  }
  batchResult() {
    this.refuseColumnsThatWouldCollapse();
    const results = this.rows();
    const sql = this.sql.trimStart().toLowerCase();
    const changes = ["insert ", "delete ", "update "].some((verb) => sql.startsWith(verb))
      ? this.sqlite.prepare("select changes() as n").all()[0]?.n
      : 0;
    return { results, success: true, meta: { changes: Number(changes) } };
  }
  private beforeLoneStatement() {
    this.hooks.beforeRead?.(this.sql);
  }
  async all() {
    this.beforeLoneStatement();
    return { results: this.rows(), success: true, meta: {} };
  }
  async run() {
    this.beforeLoneStatement();
    const r = this.sqlite.prepare(this.sql).run(...this.params);
    return { results: [], success: true, meta: { changes: Number(r.changes) } };
  }
  async raw() {
    this.beforeLoneStatement();
    const st = this.read();
    st.setReturnArrays?.(true);
    return st.all(...this.params) as unknown as unknown[][];
  }
  async first() {
    this.beforeLoneStatement();
    return this.rows()[0] ?? null;
  }
}

function standInD1(sqlite: RawDb, ran?: Ran[]) {
  const hooks: StandInHooks = { beforeBatch: null, beforeAnyBatch: null, afterBatch: null, beforeRead: null, batches: 0 };
  return {
    hooks,
    prepare: (sql: string) => {
      if (bytes(sql) > D1_MAX_SQL_BYTES) throw new Error(`D1_ERROR: statement too long (${bytes(sql)} bytes)`);
      return new StandInStatement(sqlite, sql, hooks, [], ran);
    },
    async batch(stmts: StandInStatement[]) {
      const any = hooks.beforeAnyBatch;
      hooks.beforeAnyBatch = null;
      await any?.();
      const writes = stmts.some((st) => !/^\s*select\b/i.test(st.sql));
      const before = writes ? hooks.beforeBatch : null;
      if (writes) hooks.beforeBatch = null;
      await before?.(stmts.map((st) => st.sql));
      hooks.batches++;
      sqlite.exec("BEGIN");
      let out;
      try {
        out = stmts.map((st) => st.batchResult());
        sqlite.exec("COMMIT");
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
      const after = writes ? hooks.afterBatch : null;
      if (writes) hooks.afterBatch = null;
      await after?.();
      return out;
    },
  };
}

const MIGRATIONS = new URL("../../../packages/db/migrations/", import.meta.url);

export function applyMigration(raw: RawDb, file: string) {
  for (const stmt of readFileSync(new URL(file, MIGRATIONS), "utf8").split("--> statement-breakpoint")) if (stmt.trim()) raw.exec(stmt);
}

export function migratedDb(
  ran?: Ran[],
  isApplied: (file: string) => boolean = () => true,
): { raw: RawDb; db: DB; hooks: StandInHooks; binding: D1Database } {
  const raw = new DatabaseSync(":memory:");
  for (const f of readdirSync(MIGRATIONS)
    .filter((x) => x.endsWith(".sql"))
    .sort()
    .filter(isApplied))
    applyMigration(raw, f);
  raw.exec("PRAGMA foreign_keys = ON");
  const d1 = standInD1(raw, ran);
  const binding = d1 as unknown as D1Database;
  const db = drizzle(binding, { schema }) as unknown as DB;
  return { raw, db, hooks: d1.hooks, binding };
}
