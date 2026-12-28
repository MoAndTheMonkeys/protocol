import { expect, it } from "vitest";
import { migratedDb } from "./standInD1.ts";

const PARENTS_DELETED_ONE_ROW_AT_A_TIME_MAY_SKIP_THE_INDEX = [
  "answer_import_change.org_id -> organization",
  "event.created_by -> user",
  "invitation.inviter_id -> user",
  "invitation_event_limit.org_id -> organization",
  "member_event.user_id -> user",
  "member_event_limit.user_id -> user",
  "support_thread.user_id -> user",
];

type Row = Record<string, unknown>;

it("every foreign key's child column leads an index", () => {
  const { raw } = migratedDb();
  const all = (sql: string) => raw.prepare(sql).all() as Row[];
  const tables = all("select name from sqlite_master where type = 'table'")
    .map((t) => String(t.name))
    .filter((n) => !n.startsWith("sqlite_") && !n.startsWith("_cf_") && !n.startsWith("d1_") && n !== "__drizzle_migrations");
  const missing: string[] = [];
  for (const table of tables) {
    const leads = new Set<string>();
    for (const ix of all(`pragma index_list('${table}')`)) {
      const first = all(`pragma index_info('${String(ix.name)}')`)[0];
      if (first) leads.add(String(first.name));
    }
    const pk = all(`pragma table_info('${table}')`).filter((c) => Number(c.pk) === 1);
    if (pk[0]) leads.add(String(pk[0].name));
    for (const fk of all(`pragma foreign_key_list('${table}')`)) {
      if (!leads.has(String(fk.from))) missing.push(`${table}.${String(fk.from)} -> ${String(fk.table)}`);
    }
  }
  expect(missing.sort()).toEqual(PARENTS_DELETED_ONE_ROW_AT_A_TIME_MAY_SKIP_THE_INDEX);
});
