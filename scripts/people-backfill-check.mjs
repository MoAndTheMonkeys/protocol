import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { groupForBackfill, nameKey } from "../packages/domain/src/index.ts";

const out = process.argv[2];
if (!out || !/^([a-zA-Z]:)?[\\/]/.test(out)) {
  console.error("usage: node scripts/people-backfill-check.mjs <absolute scratch dir>");
  process.exit(2);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = join(root, "apps/api/node_modules/.bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "migrations"), { recursive: true });
const migDir = join(root, "packages/db/migrations");
for (const f of readdirSync(migDir).filter((f) => /^000[0-6]_.*\.sql$/.test(f))) cpSync(join(migDir, f), join(out, "migrations", f));
writeFileSync(join(out, "w.js"), "export default {}\n");
writeFileSync(
  join(out, "wrangler.jsonc"),
  JSON.stringify({
    name: "people-backfill-check",
    main: "w.js",
    compatibility_date: "2026-12-01",
    d1_databases: [
      {
        binding: "DB",
        database_name: "people-backfill-check",
        database_id: "00000000-0000-0000-0000-000000000606",
        migrations_dir: "./migrations",
      },
    ],
  }),
);
const env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
const run = (args) => execFileSync(wrangler, args, { cwd: out, env, encoding: "utf8", shell: process.platform === "win32" });
const db = join(out, "db");
run(["d1", "migrations", "apply", "DB", "--local", "--persist-to", db]);

const G = [
  ["g01", "o1", "e1", "معالي خالد بن تجريب الافتراضي", "0520999001", "هيئة تجريبية"],
  ["g02", "o1", "e2", "خالد بن تجريب الافتراضى", "0520999001", "جهة أخرى تجريبية"],
  ["g03", "o1", "e3", "سلطان بن فهد التدريبي", "0520999001", "هيئة تجريبية"],
  ["g04", "o1", "e1", "فهد بن ناصر القصصي", null, "شركة النموذج للتقنية"],
  ["g05", "o1", "e2", "فهد ابن ناصر القصصي", null, "شركة  النموذج للتقنيه"],
  ["g06", "o1", "e3", "فهد بن ناصر القصصي", "0520999004", "شركة النموذج للتقنية"],
  ["g07", "o1", "e1", "ريم بنت حمد النموذجي", null, null],
  ["g08", "o1", "e2", "ريم بنت حمد النموذجي", null, null],
  ["g09", "o1", "e1", "نايف بن خالد الحكائي", "0520999005", null],
  ["g10", "o1", "e1", "نايف بن خالد الحكائي", "0520999005", null],
  ["g11", "o1", "e2", "نايف بن خالد الحكائي", "0520999005", null],
  ["g12", "o1", "e1", "سارة بنت علي الوهمي", "0520999006", "جامعة تجريبية"],
  ["g13", "o1", "e2", "سارة بنت علي الوهمي", "0520999007", "جامعة تجريبية"],
  ["g14", "o1", "e3", "سارة بنت علي الوهمي", null, "جامعة تجريبية"],
  ["g15", "o2", "e9", "معالي خالد بن تجريب الافتراضي", "0520999001", "هيئة تجريبية"],
  ["g16", "o2", "e9", "فهد بن ناصر القصصي", null, "شركة النموذج للتقنية"],
  ["g17", "o1", "e3", "تركي بن صالح الروائي", null, "مستشفى «تجريبي»."],
  ["g18", "o1", "e1", "تركي بن صالح الروائي", null, "مستشفى تجريبي"],
];
const q = (v) => (v === null ? "NULL" : `'${String(v).replace(/'/g, "''")}'`);
const sql = [
  "INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'جهة فحص 1', 'bf-o1', 1), ('o2', 'جهة فحص 2', 'bf-o2', 1);",
  ...["e1", "e2", "e3"].map((e) => `INSERT INTO event (id, org_id, name_ar) VALUES ('${e}', 'o1', 'فعالية ${e}');`),
  "INSERT INTO event (id, org_id, name_ar) VALUES ('e9', 'o2', 'فعالية e9');",
  ...G.map(
    ([id, org, ev, name, phone, entity], i) =>
      `INSERT INTO guest (id, org_id, event_id, name, name_key, phone, entity, created_at, updated_at) VALUES (${[id, org, ev, name, nameKey(name), phone, entity, i + 1, i + 1].map(q).join(", ")});`,
  ),
].join("\n");
const executeSqlFile = (name, text, ...flags) => {
  writeFileSync(join(out, name), text);
  return run(["d1", "execute", "DB", "--local", "--persist-to", db, ...flags, "--file", join(out, name)]);
};
executeSqlFile("guests.sql", sql);
cpSync(join(migDir, "0007_people.sql"), join(out, "migrations", "0007_people.sql"));
run(["d1", "migrations", "apply", "DB", "--local", "--persist-to", db]);
const res = JSON.parse(
  executeSqlFile(
    "read.sql",
    "SELECT g.id, g.person_id, p.org_id AS porg, g.org_id AS gorg FROM guest g LEFT JOIN person p ON p.id = g.person_id ORDER BY g.id;",
    "--json",
  ),
);
const rows = res[0].results;

const groups = groupForBackfill(
  G.map(([id, orgId, eventId, name, phone, entity]) => ({ id, orgId, eventId, nameKey: nameKey(name), phone, entity })),
);
let failures = 0;
const sqlPerson = new Map(rows.map((r) => [r.id, r.person_id]));
for (const a of G)
  for (const b of G) {
    if (a[0] >= b[0]) continue;
    const inSql = sqlPerson.get(a[0]) === sqlPerson.get(b[0]);
    const inRule = groups.get(a[0]) === groups.get(b[0]);
    if (inSql !== inRule) {
      failures++;
      console.log(`FAIL  ${a[0]} and ${b[0]}: SQL ${inSql ? "joins" : "keeps apart"}, rule ${inRule ? "joins" : "keeps apart"}`);
    }
  }
const unlinked = rows.filter((r) => !r.person_id).length;
const crossOrg = rows.filter((r) => r.porg !== r.gorg).length;
const persons = new Set(rows.map((r) => r.person_id)).size;
console.log(
  `${G.length} guests, ${persons} people (rule: ${new Set(groups.values()).size}), ${unlinked} unlinked, ${crossOrg} across organisations`,
);
if (unlinked || crossOrg) failures++;
console.log(failures ? `FAIL  ${failures} difference(s)` : "PASS  the SQL backfill and the domain rule make the same people");
process.exit(failures ? 1 : 0);
