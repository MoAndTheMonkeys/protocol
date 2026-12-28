import { createRequire } from "node:module";
import { Client, enrolAuthenticator, localBase, localSql, makeOrganisation, signUp } from "./lib/local.cjs";
import { proofs } from "./lib/report.cjs";

const fc = createRequire(new URL("../apps/api/package.json", import.meta.url))("fast-check");

const argv = process.argv.slice(2);
const flagValue = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const BASE = localBase(argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")));
const RUNS = Number(flagValue("--runs") ?? 30);
const SEED = flagValue("--seed") === undefined ? undefined : Number(flagValue("--seed"));
const PATH = flagValue("--path");
const TIME_LIMIT_MS = Number(flagValue("--minutes") ?? 6) * 60_000;
const RUN = Date.now().toString(36);
const MAX_COMMANDS = Number(flagValue("--commands") ?? 24);
const ZONE_SEATS = 4;
const ZONE_LABELS = ["1", "2", "3", "4"];
const ANSWERS_PER_RUN = 6;
const STOP_WRITES = new Set(["event_status", "export", "opt_out", "needs_call"]);
const STATUSES = ["not_called", "no_answer", "confirmed", "declined", "tentative"];
const ARABIC_LETTERS = [..."بتثجحخدذرزسشصضطظعغفقكلمنهوي"];

let workerRestarted = false;
class CheckedClient extends Client {
  constructor() {
    super(BASE, { timeoutMs: 30_000 });
  }
  async call(method, path, body) {
    const r = await super.call(method, path, body);
    if (r.status === 503 && r.text.includes("restarted mid-request")) workerRestarted = true;
    if (r.status >= 500) throw new Error(`server error ${r.status} on ${method} ${path}: ${r.text.slice(0, 300)}`);
    return r;
  }
}

const sqlAtOnce = localSql(BASE);
let sqlQueue = Promise.resolve();
const sql = (command) => {
  const next = sqlQueue.then(() => sqlAtOnce(command));
  sqlQueue = next.catch(() => undefined);
  return next;
};
const quoted = (ids) => ids.map((id) => `'${id}'`).join(", ");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const brief = (r) => `${r.status} ${typeof r.data === "object" ? JSON.stringify(r.data).slice(0, 160) : String(r.data).slice(0, 80)}`;

let counter = 0;
const inventedName = () => {
  let n = ++counter;
  let word = "";
  do {
    word += ARABIC_LETTERS[n % ARABIC_LETTERS.length];
    n = Math.floor(n / ARABIC_LETTERS.length);
  } while (n > 0);
  return `ضيف فحص ${word} ${ARABIC_LETTERS[Math.floor(Math.random() * ARABIC_LETTERS.length)]}${RUN.slice(-3)}`;
};
const inventedPhone = () => `052099${String(Math.floor(Math.random() * 10000)).padStart(4, "0")}`;

const people = {};
const ROLES_OF = { admin: "admin", manager: "manager", coord: "coordinator", door: "door", client: "client", other: "admin" };
const ORG_A = `org_inv_${RUN}_a`;
const ORG_B = `org_inv_${RUN}_b`;
const memberId = (key) => `mem_inv_${RUN}_${key}`;

async function setUpAccounts() {
  for (const key of Object.keys(ROLES_OF)) {
    const c = new CheckedClient();
    const { email, password } = await signUp(c, `inv-${RUN}-${key}@check.example`, `فحص ${key}`);
    people[key] = { c, email, password };
  }
  const membersIn = (org) =>
    Object.entries(ROLES_OF)
      .filter(([key]) => (key === "other" ? ORG_B : ORG_A) === org)
      .map(([key, role]) => ({ email: people[key].email, role, memberId: memberId(key) }));
  await makeOrganisation(sql, { id: ORG_A, name: "جهة فحص الثوابت أ", slug: `inv-${RUN}-a`, members: membersIn(ORG_A) });
  await makeOrganisation(sql, { id: ORG_B, name: "جهة فحص الثوابت ب", slug: `inv-${RUN}-b`, members: membersIn(ORG_B) });
  await enrolAuthenticator(people.admin.c, people.admin.password);
  await enrolAuthenticator(people.other.c, people.other.password);
}
const as = (actor) => people[actor].c;

async function retryLimited(send) {
  for (let i = 0; ; i++) {
    const r = await send();
    if (r.status !== 429 || i === 15) return r;
    await sleep(5000);
  }
}

async function newEvent(actor, nameAr) {
  const r = await as(actor).call("POST", "/api/events", { nameAr, startsOn: "2027-03-01", venue: "قاعة الفحص" });
  if (r.status !== 201) throw new Error(`create event: ${brief(r)}`);
  return r.data.id;
}

async function newGuest(actor, eventId, seats) {
  const r = await as(actor).call("POST", `/api/events/${eventId}/guests`, { name: inventedName(), phone: inventedPhone(), seats });
  if (r.status !== 201) throw new Error(`add guest: ${brief(r)}`);
  return r.data.guest.id;
}

const reaches = (m, actor, eventId) => {
  if (actor === "other") return false;
  if (actor !== "manager" || m.scope === "all") return true;
  return m.scope.includes(eventId);
};
const GRANTS = {
  "guest.add": ["admin", "manager", "coord"],
  "guest.update": ["admin", "manager", "coord"],
  "guest.delete": ["admin", "manager"],
  "guest.import": ["admin", "manager"],
  "seating.place": ["admin", "manager"],
};
const grants = (actor, action) => actor === "other" || GRANTS[action].includes(actor);

const listOf = (columns, rest) =>
  `(SELECT json_group_array(json_array(${columns.map((_, i) => `c${i}`).join(", ")})) FROM (SELECT ${columns
    .map((c, i) => `${c} AS c${i}`)
    .join(", ")} ${rest}))`;
async function rowsOf(...lists) {
  const [[row]] = await sql(`SELECT ${lists.join(", ")}`);
  return row.map((cell) => JSON.parse(cell));
}
const GUEST_COLUMNS = [
  "id",
  "event_id",
  "version",
  "seats",
  "status",
  "deleted_at IS NOT NULL",
  "notes",
  "import_job_id",
  "answer_via",
  "name",
  "phone",
  "deleted_at",
  "updated_at",
  "updated_by",
  "person_id",
  "details",
];
const guestsOfA = (m) => listOf(GUEST_COLUMNS, `FROM guest WHERE org_id = '${ORG_A}' AND event_id IN (${quoted(m.eventIds)}) ORDER BY id`);

async function snapshot(m) {
  const events = quoted(m.eventIds);
  const [guests, placements, lines, evs, jobs, tokens, activity, assigned, zones] = await rowsOf(
    guestsOfA(m),
    listOf(
      ["guest_id", "zone_id", "session_key", "version", "removed_at IS NOT NULL", "seat_nos", "updated_at"],
      `FROM placement WHERE org_id = '${ORG_A}' AND event_id IN (${events}) ORDER BY guest_id`,
    ),
    listOf(
      ["guest_id", "sum(coalesce(field, '') <> 'placement')", "sum(coalesce(field, '') = 'placement')"],
      `FROM activity WHERE org_id = '${ORG_A}' AND event_id IN (${events}) AND guest_id IS NOT NULL GROUP BY guest_id ORDER BY guest_id`,
    ),
    listOf(["id", "status", "deleted_at", "updated_at"], `FROM event WHERE id IN (${events}) ORDER BY id`),
    listOf(["id", "undone_at"], `FROM import_job WHERE event_id IN (${events}) ORDER BY id`),
    listOf(
      ["id", "guest_id", "seats_max", "revoked_at", "used_at", "created_at"],
      `FROM answer_token WHERE event_id IN (${events}) ORDER BY id`,
    ),
    listOf(
      ["rowid", "event_id", "action", "guest_id", "field", "coalesce(via, user_name)"],
      `FROM activity WHERE org_id = '${ORG_A}' AND event_id IN (${events}) ORDER BY rowid`,
    ),
    listOf(
      ["event_id"],
      `FROM member_event WHERE org_id = '${ORG_A}' AND user_id = (SELECT user_id FROM member WHERE id = '${memberId("manager")}') ORDER BY event_id`,
    ),
    listOf(["id", "seats", "version"], `FROM zone WHERE event_id IN (${events}) ORDER BY id`),
  );
  return { guests, placements, lines, evs, jobs, tokens, activity, assigned, zones };
}
const recordOfA = (snap) =>
  JSON.stringify([snap.guests, snap.placements, snap.lines, snap.evs, snap.jobs, snap.tokens, snap.activity.length, snap.zones]);

function fail(what, detail) {
  throw new Error(`${what}: ${detail}`);
}

const tally = new Map();
const held = (name) => tally.set(name, (tally.get(name) ?? 0) + 1);

function verify(m, before, after, label) {
  const beforeVersions = new Map(before.guests.map((g) => [g[0], g[2]]));
  for (const g of after.guests) {
    const [id, , version, seats, status, deleted] = g;
    if (beforeVersions.has(id) && version < beforeVersions.get(id))
      fail(`${label}: a guest version went down`, `${id} ${beforeVersions.get(id)} to ${version}`);
    const want = m.guests.get(id);
    if (!want) fail(`${label}: a guest row the model does not know`, id);
    if (version !== want.version) fail(`${label}: guest version`, `${id} stored ${version}, model ${want.version}`);
    if (Boolean(deleted) !== want.deleted) fail(`${label}: guest deleted`, `${id} stored ${deleted}, model ${want.deleted}`);
    if (seats !== want.seats) fail(`${label}: guest seats`, `${id} stored ${seats}, model ${want.seats}`);
    if (status !== want.status) fail(`${label}: guest status`, `${id} stored ${status}, model ${want.status}`);
  }
  held("versions never go down, and every guest's version is one more than its landed changes");
  const lineCounts = new Map(after.lines.map(([id, guestLines, placementLines]) => [id, [guestLines, placementLines]]));
  for (const [id, want] of m.guests) {
    const [guestLines, placementLines] = lineCounts.get(id) ?? [0, 0];
    if (guestLines !== want.lines) fail(`${label}: guest history lines`, `${id} stored ${guestLines}, model ${want.lines}`);
    const place = m.places.get(id);
    if (placementLines !== (place?.lines ?? 0))
      fail(`${label}: placement history lines`, `${id} stored ${placementLines}, model ${place?.lines ?? 0}`);
  }
  held("every landed change has its history lines and a refused one has none");
  const beforePlaces = new Map(before.placements.map((p) => [p[0], p[3]]));
  const taken = new Map();
  let heldSeats = 0;
  const seatsOf = new Map(after.guests.map((g) => [g[0], g[3]]));
  for (const [guestId, zoneId, sessionKey, version, removed, seatNos] of after.placements) {
    if (beforePlaces.has(guestId) && version < beforePlaces.get(guestId)) fail(`${label}: a placement version went down`, guestId);
    const want = m.places.get(guestId);
    if (!want) fail(`${label}: a placement the model does not know`, guestId);
    if (version !== want.version) fail(`${label}: placement version`, `${guestId} stored ${version}, model ${want.version}`);
    if (Boolean(removed) !== want.removed) fail(`${label}: placement removed`, `${guestId} stored ${removed}, model ${want.removed}`);
    want.seatNos = JSON.parse(seatNos);
    if (removed) continue;
    heldSeats += seatsOf.get(guestId) ?? 0;
    for (const label2 of want.seatNos) {
      if (!ZONE_LABELS.includes(label2)) fail(`${label}: a seat label outside the zone`, `${guestId} ${label2}`);
      const key = `${zoneId}|${sessionKey}|${label2}`;
      if (taken.has(key)) fail(`${label}: one seat given twice`, `${label2} to ${taken.get(key)} and ${guestId}`);
      taken.set(key, guestId);
    }
  }
  held("no seat number is held by two live places in one zone and session");
  if (heldSeats > ZONE_SEATS && !m.overAllowed)
    fail(`${label}: the zone holds more than its seats with no confirmed over`, `${heldSeats} of ${ZONE_SEATS}`);
  held("a zone holds no more than its seats unless a person confirmed going over or a placed party grew");
  for (const [id, status] of after.evs.map((e) => [e[0], e[1]])) {
    if (m.events.get(id) !== status) fail(`${label}: event status`, `${id} stored ${status}, model ${m.events.get(id)}`);
  }
  const g1 = after.guests.find((g) => g[0] === m.linkGuest);
  const newest = after.tokens.filter((t) => t[1] === m.linkGuest).sort((a, b) => b[5] - a[5] || (b[0] > a[0] ? 1 : -1))[0];
  if (newest && newest[2] !== m.allotment) fail(`${label}: the answer link's allotment`, `stored ${newest[2]}, model ${m.allotment}`);
  if (g1 && g1[8] === "link" && g1[3] > Math.max(1, newest?.[2] ?? 0))
    fail(`${label}: a link answer confirmed more seats than its allotment`, `${g1[3]} of ${newest?.[2]}`);
  held("an answer link never confirms more seats than its allotment");
}

async function statusLines(m) {
  const [rows] = await sql(
    `SELECT rowid, event_id, new_value FROM activity WHERE org_id = '${ORG_A}' AND event_id IN (${quoted(m.eventIds)}) AND action = 'event_status' ORDER BY rowid;`,
  );
  for (const [rowid, , value] of rows) m.statusLine.set(rowid, value);
}

function closedOrdering(m, snap, label) {
  const closed = new Map(m.eventIds.map((id) => [id, false]));
  for (const [rowid, eventId, action, guestId, field, by] of snap.activity) {
    if (action === "event_status") {
      const value = m.statusLine.get(rowid);
      closed.set(eventId, value === "closed" || value === "archived");
      continue;
    }
    if (closed.get(eventId) && !STOP_WRITES.has(action))
      fail(`${label}: a write landed on a closed event`, `${action} ${field ?? ""} of guest ${guestId ?? ""} by ${by}, line ${rowid}`);
  }
  held("a closed event takes no write but the stop-writes");
}

let commandsRun = 0;
async function act(m, label, body, { refusal } = {}) {
  commandsRun++;
  const before = await snapshot(m);
  const outcome = await body(before);
  await statusLines(m);
  const after = await snapshot(m);
  if (outcome?.refused || refusal) {
    if (recordOfA(before) !== recordOfA(after)) fail(`${label}: a refused request changed organisation A's data`, "the rows differ");
    held("a refused request changes nothing");
  }
  verify(m, before, after, label);
  closedOrdering(m, after, label);
  return outcome;
}

const expectStatus = (label, r, want) => {
  const wants = Array.isArray(want) ? want : [want];
  if (!wants.includes(r.status)) fail(`${label}: answered ${r.status}, the model expected ${wants.join(" or ")}`, brief(r));
};

const pickGuest = (m, pick, filter = () => true) => {
  const list = [...m.guests.values()].filter(filter);
  return list.length ? list[pick % list.length] : null;
};

function applySeatChange(m, g, seats) {
  const place = m.places.get(g.id);
  if (place && !place.removed && seats < place.seatNos.length) {
    place.version += 1;
    place.seatNos = place.seatNos.slice(0, seats);
  }
  g.seats = seats;
}

function zoneHeld(m) {
  let total = 0;
  for (const [guestId, p] of m.places) if (!p.removed) total += m.guests.get(guestId).seats;
  return total;
}

function patchExpect(m, actor, g, change, stale) {
  if (!grants(actor, "guest.update")) return { status: 403 };
  if (actor === "other" || !reaches(m, actor, g.eventId) || g.deleted) return { status: 404 };
  if (m.events.get(g.eventId) !== "active") return { status: 409, error: "event_closed" };
  if (stale) return { status: 409, error: "stale" };
  const [field, value] = Object.entries(change)[0];
  if (g[field] === value) return { status: 200, noop: true };
  return { status: 200 };
}

function applyPatch(m, g, change) {
  const [field, value] = Object.entries(change)[0];
  if (field === "seats") {
    applySeatChange(m, g, value);
    if (g.id === m.linkGuest) m.allotment = value;
  } else g[field] = value;
  g.version += 1;
  g.lines += 1;
  if (zoneHeld(m) > ZONE_SEATS) m.overAllowed = true;
}

const changeArb = fc.oneof(
  fc.record({ seats: fc.integer({ min: 1, max: 3 }) }),
  fc.record({ status: fc.constantFrom(...STATUSES) }),
  fc.record({ notes: fc.constantFrom("ملاحظة أولى", "ملاحظة ثانية") }),
);
const actorArb = fc.oneof(
  { weight: 3, arbitrary: fc.constant("admin") },
  { weight: 2, arbitrary: fc.constant("manager") },
  { weight: 2, arbitrary: fc.constant("coord") },
  { weight: 1, arbitrary: fc.constantFrom("door", "client", "other") },
);

class PatchGuest {
  constructor(actor, pick, change, stale, twice) {
    Object.assign(this, { actor, pick, change, stale, twice });
  }
  check(m) {
    return m.guests.size > 0;
  }
  async run(m) {
    const g = pickGuest(m, this.pick);
    const label = this.toString();
    await act(m, label, async () => {
      const want = patchExpect(m, this.actor, g, this.change, this.stale);
      const body = { version: this.stale ? g.version + 5 : g.version, changes: this.change };
      const send = () => as(this.actor).call("PATCH", `/api/guests/${g.id}`, body);
      const answers = this.twice ? await Promise.all([send(), send()]) : [await send()];
      if (want.status !== 200 || want.noop) {
        for (const r of answers) expectStatus(label, r, want.status);
        if (want.error && answers.some((r) => r.data?.error !== want.error)) fail(`${label}: refusal`, answers.map(brief).join(" | "));
        return { refused: true };
      }
      const landed = answers.filter((r) => r.status === 200);
      if (landed.length !== 1) fail(`${label}: one save of a change at one version must land exactly once`, answers.map(brief).join(" | "));
      for (const r of answers.filter((x) => x.status !== 200)) expectStatus(label, r, 409);
      applyPatch(m, g, this.change);
      return {};
    });
  }
  toString() {
    return `PatchGuest(${this.actor}, #${this.pick}, ${JSON.stringify(this.change)}${this.stale ? ", stale" : ""}${this.twice ? ", twice at once" : ""})`;
  }
}

class AddGuest {
  constructor(actor, inE2, seats) {
    Object.assign(this, { actor, inE2, seats });
  }
  check() {
    return true;
  }
  async run(m) {
    const eventId = this.inE2 ? m.e2 : m.e1;
    const label = this.toString();
    await act(m, label, async () => {
      let want = 201;
      if (actor404(m, this.actor, eventId)) want = 404;
      else if (!grants(this.actor, "guest.add")) want = 403;
      else if (this.actor === "other") want = 404;
      else if (m.events.get(eventId) !== "active") want = 409;
      const r = await as(this.actor).call("POST", `/api/events/${eventId}/guests`, {
        name: inventedName(),
        phone: inventedPhone(),
        seats: this.seats,
      });
      expectStatus(label, r, want);
      if (want !== 201) return { refused: true };
      m.guests.set(r.data.guest.id, guestModel(r.data.guest.id, eventId, this.seats, 1));
      return {};
    });
  }
  toString() {
    return `AddGuest(${this.actor}, ${this.inE2 ? "E2" : "E1"}, seats ${this.seats})`;
  }
}

const actor404 = (m, actor, eventId) => actor === "manager" && !reaches(m, actor, eventId);
const guestModel = (id, eventId, seats, lines) => ({
  id,
  eventId,
  version: 1,
  seats,
  status: "not_called",
  notes: null,
  deleted: false,
  lines,
});

class DeleteOrRestore {
  constructor(actor, pick, stale) {
    Object.assign(this, { actor, pick, stale });
  }
  check(m) {
    return m.guests.size > 0;
  }
  async run(m) {
    const g = pickGuest(m, this.pick);
    const restore = g.deleted;
    const label = `${this.toString()} on ${restore ? "a deleted guest (restore)" : "a live guest (delete)"}`;
    await act(m, label, async () => {
      let want = 200;
      if (!grants(this.actor, "guest.delete")) want = 403;
      else if (this.actor === "other" || !reaches(m, this.actor, g.eventId)) want = 404;
      else if (m.events.get(g.eventId) !== "active") want = 409;
      else if (this.stale) want = 409;
      const path = restore ? `/api/guests/${g.id}/restore` : `/api/guests/${g.id}`;
      const r = await as(this.actor).call(restore ? "POST" : "DELETE", path, { version: this.stale ? g.version + 5 : g.version });
      expectStatus(label, r, want);
      if (want !== 200) return { refused: true };
      g.deleted = !restore;
      g.version += 1;
      g.lines += 1;
      return {};
    });
  }
  toString() {
    return `DeleteOrRestore(${this.actor}, #${this.pick}${this.stale ? ", stale" : ""})`;
  }
}

class SetEventStatus {
  constructor(actor, inE2, action) {
    Object.assign(this, { actor, inE2, action });
  }
  check() {
    return true;
  }
  async run(m) {
    const eventId = this.inE2 ? m.e2 : m.e1;
    const label = this.toString();
    await act(m, label, async () => {
      const now = m.events.get(eventId);
      let want = 200;
      if (actor404(m, this.actor, eventId) || this.actor === "door") want = this.actor === "door" ? 403 : 404;
      else if (this.actor === "other") want = 404;
      else if (this.action === "reopen" ? this.actor !== "admin" : !["admin", "manager"].includes(this.actor)) want = 403;
      else if ((this.action === "close") === (now !== "active")) want = 409;
      const r = await as(this.actor).call("POST", `/api/events/${eventId}/status`, { action: this.action });
      expectStatus(label, r, want);
      if (want !== 200) return { refused: true };
      m.events.set(eventId, this.action === "close" ? "closed" : "active");
      return {};
    });
  }
  toString() {
    return `SetEventStatus(${this.actor}, ${this.inE2 ? "E2" : "E1"}, ${this.action})`;
  }
}

class CloseBetweenWrites {
  constructor(changes, closeAt, withAnswer, placePick) {
    Object.assign(this, { changes, closeAt, withAnswer, placePick });
  }
  check(m) {
    return m.events.get(m.e1) === "active" && liveIn(m, m.e1).length >= 1;
  }
  async run(m) {
    const live = liveIn(m, m.e1);
    const label = this.toString();
    const answering = this.withAnswer && m.answersUsed < ANSWERS_PER_RUN && !m.guests.get(m.linkGuest).deleted;
    if (answering) m.answersUsed += 1;
    const seatable = live.filter((g) => g.status !== "declined");
    const placing = this.placePick === null || !seatable.length ? null : seatable[this.placePick % seatable.length];
    await act(m, label, async () => {
      const writes = live.map((g, i) => {
        const change = this.changes[i % this.changes.length];
        const actor = i % 2 ? "admin" : "coord";
        return {
          kind: "patch",
          g,
          change,
          send: () => as(actor).call("PATCH", `/api/guests/${g.id}`, { version: g.version, changes: change }),
        };
      });
      if (answering)
        writes.push({ kind: "answer", send: () => m.guestClient.call("POST", `/api/answer/${m.token}`, { answer: "attend", seats: 1 }) });
      if (placing) {
        const seen = m.places.get(placing.id)?.version ?? 0;
        writes.push({
          kind: "place",
          g: placing,
          send: () =>
            as("admin").call("POST", `/api/events/${m.e1}/seating/place`, {
              zoneId: m.zoneId,
              items: [{ guestId: placing.id, version: seen }],
              allowOver: true,
            }),
        });
      }
      const at = this.closeAt % (writes.length + 1);
      const sends = [
        ...writes.slice(0, at).map((w) => w.send),
        () => as("admin").call("POST", `/api/events/${m.e1}/status`, { action: "close" }),
        ...writes.slice(at).map((w) => w.send),
      ];
      const answers = await Promise.all(sends.map((send) => send()));
      const closing = answers.splice(at, 1)[0];
      expectStatus(label, closing, 200);
      m.events.set(m.e1, "closed");
      writes.forEach((w, i) => {
        const r = answers[i];
        const declinedMeanwhile = w.kind === "place" && r.status === 400 && r.data?.error === "guest_declined";
        if (declinedMeanwhile) return;
        expectStatus(`${label}: ${w.kind}`, r, [200, 409]);
        if (r.status === 409 && !["event_closed", "stale"].includes(r.data?.error)) fail(`${label}: a ${w.kind} beside a close`, brief(r));
        if (r.status !== 200) return;
        if (w.kind === "patch") {
          const [field, value] = Object.entries(w.change)[0];
          if (w.g[field] !== value) applyPatch(m, w.g, w.change);
        } else if (w.kind === "answer") {
          const g = m.guests.get(m.linkGuest);
          const changed = Number(g.status !== "confirmed") + Number(g.seats !== 1);
          if (!changed) return;
          g.status = "confirmed";
          if (g.seats !== 1) applySeatChange(m, g, 1);
          g.version += 1;
          g.lines += changed;
        } else {
          const p = m.places.get(w.g.id) ?? { version: 0, removed: true, lines: 0, seatNos: [] };
          p.version += 1;
          p.removed = false;
          p.lines += 1;
          m.places.set(w.g.id, p);
          m.overAllowed = true;
        }
      });
      return {};
    });
  }
  toString() {
    return `CloseBetweenWrites(${this.changes.map((c) => JSON.stringify(c)).join(" ")}, close at ${this.closeAt}${this.withAnswer ? ", an answer" : ""}${this.placePick === null ? "" : `, a place #${this.placePick}`})`;
  }
}

const liveIn = (m, eventId) => [...m.guests.values()].filter((g) => g.eventId === eventId && !g.deleted);

class NarrowManager {
  constructor(choice) {
    this.choice = choice;
  }
  check() {
    return true;
  }
  async run(m) {
    const events = this.choice === "all" ? "all" : this.choice === "E1" ? [m.e1] : this.choice === "E2" ? [m.e2] : [m.e1, m.e2];
    await act(m, this.toString(), async () => {
      const r = await as("admin").call("PUT", `/api/members/${memberId("manager")}/events`, { events });
      expectStatus(this.toString(), r, 200);
      m.scope = events;
      return {};
    });
    const probe = await as("manager").call("GET", `/api/events/${m.e2}`);
    const want = reaches(m, "manager", m.e2) ? 200 : 404;
    expectStatus(`${this.toString()}: the manager's next read of E2`, probe, want);
    held("a narrowing takes effect on the member's very next request");
  }
  toString() {
    return `NarrowManager(${this.choice})`;
  }
}

function placeExpect(m, actor, g, allowOver, stale) {
  if (actor404(m, actor, m.e1)) return { status: [404] };
  if (!grants(actor, "seating.place")) return { status: [403] };
  if (actor === "other") return { status: [404] };
  if (m.events.get(m.e1) !== "active") return { status: [409] };
  if (g.deleted) return { status: [400] };
  if (g.status === "declined") return { status: [400] };
  if (stale) return { status: [409] };
  const place = m.places.get(g.id);
  const here = place && !place.removed;
  let others = 0;
  for (const [guestId, p] of m.places) if (!p.removed && guestId !== g.id) others += m.guests.get(guestId).seats;
  const over = Math.max(0, others + g.seats - ZONE_SEATS);
  const alreadyHere = here ? Math.min(g.seats, place.seatNos.length) : 0;
  if (over > 0 && !allowOver && alreadyHere < g.seats) return { status: [409], error: "over_capacity" };
  return { status: over > 0 ? [200, 409] : [200], over: over > 0 };
}

class Place {
  constructor(actor, pick, allowOver, stale) {
    Object.assign(this, { actor, pick, allowOver, stale });
  }
  check(m) {
    return [...m.guests.values()].some((g) => g.eventId === m.e1);
  }
  async run(m) {
    const g = pickGuest(m, this.pick, (x) => x.eventId === m.e1);
    const label = this.toString();
    await act(m, label, async () => {
      const want = placeExpect(m, this.actor, g, this.allowOver, this.stale);
      const place = m.places.get(g.id);
      const seen = place ? place.version : 0;
      const r = await as(this.actor).call("POST", `/api/events/${m.e1}/seating/place`, {
        zoneId: m.zoneId,
        items: [{ guestId: g.id, version: this.stale ? seen + 7 : seen }],
        allowOver: this.allowOver,
      });
      expectStatus(label, r, want.status);
      if (want.error && r.data?.error !== want.error) fail(`${label}: refusal`, brief(r));
      if (r.status !== 200) return { refused: true };
      const p = m.places.get(g.id) ?? { version: 0, removed: true, lines: 0, seatNos: [] };
      p.version += 1;
      p.removed = false;
      p.lines += 1;
      p.seatNos = r.data.placed?.[0]?.seatNos ?? [];
      m.places.set(g.id, p);
      if (want.over) m.overAllowed = true;
      return {};
    });
  }
  toString() {
    return `Place(${this.actor}, #${this.pick}${this.allowOver ? ", allowOver" : ""}${this.stale ? ", stale" : ""})`;
  }
}

class PlaceTogether {
  constructor(pickA, pickB, numbersA) {
    Object.assign(this, { pickA, pickB, numbersA });
  }
  check(m) {
    return m.events.get(m.e1) === "active" && seatableIn(m).length >= 2;
  }
  async run(m) {
    const seatable = seatableIn(m);
    const a = seatable[this.pickA % seatable.length];
    const b = seatable.filter((g) => g !== a)[this.pickB % (seatable.length - 1)];
    const label = this.toString();
    await act(m, label, async () => {
      const body = (g, seatNos) => ({
        zoneId: m.zoneId,
        items: [{ guestId: g.id, version: m.places.get(g.id)?.version ?? 0 }],
        allowOver: false,
        ...(seatNos ? { seatNos } : {}),
      });
      const wanted = this.numbersA ? ZONE_LABELS.slice(0, Math.min(a.seats, ZONE_SEATS)) : null;
      const answers = await Promise.all([
        as("admin").call("POST", `/api/events/${m.e1}/seating/place`, body(a, wanted)),
        as("manager").call("POST", `/api/events/${m.e1}/seating/place`, body(b, wanted ? wanted.slice(0, b.seats) : null)),
      ]);
      [a, b].forEach((g, i) => {
        const r = answers[i];
        if (r.status === 404 && i === 1 && !reaches(m, "manager", m.e1)) return;
        expectStatus(`${label}: guest ${i + 1}`, r, [200, 409]);
        if (r.status === 409 && !["over_capacity", "stale", "seat_taken"].includes(r.data?.error))
          fail(`${label}: guest ${i + 1}`, brief(r));
        if (r.status !== 200) return;
        const p = m.places.get(g.id) ?? { version: 0, removed: true, lines: 0, seatNos: [] };
        p.version += 1;
        p.removed = false;
        p.lines += 1;
        m.places.set(g.id, p);
      });
      return {};
    });
  }
  toString() {
    return `PlaceTogether(#${this.pickA}, #${this.pickB}${this.numbersA ? ", both asking for the first seat numbers" : ""})`;
  }
}

const seatableIn = (m) => liveIn(m, m.e1).filter((g) => g.status !== "declined");

class Unplace {
  constructor(actor, pick, stale) {
    Object.assign(this, { actor, pick, stale });
  }
  check(m) {
    return [...m.places.values()].some((p) => !p.removed);
  }
  async run(m) {
    const placed = [...m.places.entries()].filter(([, p]) => !p.removed);
    const [guestId, p] = placed[this.pick % placed.length];
    const label = this.toString();
    await act(m, label, async () => {
      let want = 200;
      if (actor404(m, this.actor, m.e1)) want = 404;
      else if (!grants(this.actor, "seating.place")) want = 403;
      else if (this.actor === "other") want = 404;
      else if (m.events.get(m.e1) !== "active") want = 409;
      else if (this.stale) want = 409;
      const r = await as(this.actor).call("POST", `/api/events/${m.e1}/seating/unplace`, {
        items: [{ guestId, version: this.stale ? p.version + 7 : p.version }],
      });
      expectStatus(label, r, want);
      if (want !== 200) return { refused: true };
      p.version += 1;
      p.removed = true;
      p.lines += 1;
      return {};
    });
  }
  toString() {
    return `Unplace(${this.actor}, #${this.pick}${this.stale ? ", stale" : ""})`;
  }
}

class Answer {
  constructor(attend, seats, twice) {
    Object.assign(this, { attend, seats, twice });
  }
  check(m) {
    return m.answersUsed + (this.twice ? 2 : 1) <= ANSWERS_PER_RUN;
  }
  async run(m) {
    const g = m.guests.get(m.linkGuest);
    const label = this.toString();
    m.answersUsed += this.twice ? 2 : 1;
    await act(m, label, async () => {
      const max = Math.max(1, Math.min(500, m.allotment));
      let want = 200;
      if (g.deleted) want = 404;
      else if (m.events.get(g.eventId) !== "active") want = 409;
      else if (this.attend && (this.seats < 1 || this.seats > max)) want = 400;
      const body = this.attend ? { answer: "attend", seats: this.seats } : { answer: "decline" };
      const send = () => m.guestClient.call("POST", `/api/answer/${m.token}`, body);
      const answers = this.twice ? await Promise.all([send(), send()]) : [await send()];
      for (const r of answers) expectStatus(label, r, want);
      if (want !== 200) return { refused: true };
      const status = this.attend ? "confirmed" : "declined";
      let changed = 0;
      if (g.status !== status) changed++;
      if (this.attend && this.seats !== g.seats) changed++;
      if (!changed) return {};
      g.status = status;
      if (this.attend && this.seats !== g.seats) applySeatChange(m, g, this.seats);
      g.version += 1;
      g.lines += changed;
      if (zoneHeld(m) > ZONE_SEATS) m.overAllowed = true;
      return {};
    });
  }
  toString() {
    return `Answer(${this.attend ? `attend ${this.seats}` : "decline"}${this.twice ? ", twice at once" : ""})`;
  }
}

class Import {
  constructor(actor, rows) {
    Object.assign(this, { actor, rows });
  }
  check() {
    return true;
  }
  async run(m) {
    const label = this.toString();
    await act(m, label, async () => {
      let want = 201;
      if (actor404(m, this.actor, m.e1)) want = 404;
      else if (!grants(this.actor, "guest.import")) want = 403;
      else if (this.actor === "other") want = 404;
      else if (m.events.get(m.e1) !== "active") want = 409;
      const rows = Array.from({ length: this.rows }, () => ({ name: inventedName() }));
      const r = await as(this.actor).call("POST", `/api/events/${m.e1}/import`, { fileName: "فحص.xlsx", rows });
      expectStatus(label, r, want);
      if (want !== 201) return { refused: true };
      const [added] = await sql(`SELECT id, seats FROM guest WHERE import_job_id = '${r.data.jobId}' AND org_id = '${ORG_A}';`);
      if (added.length !== this.rows) fail(`${label}: rows added`, `${added.length} of ${this.rows}`);
      for (const [id, seats] of added) m.guests.set(id, { ...guestModel(id, m.e1, seats, 0), importJob: r.data.jobId });
      m.jobs.push({ id: r.data.jobId, undone: false });
      return {};
    });
  }
  toString() {
    return `Import(${this.actor}, ${this.rows} rows)`;
  }
}

class UndoImport {
  constructor(actor, pick, twice) {
    Object.assign(this, { actor, pick, twice });
  }
  check(m) {
    return m.jobs.length > 0;
  }
  async run(m) {
    const job = m.jobs[this.pick % m.jobs.length];
    const label = this.toString();
    await act(m, label, async (before) => {
      let want = 200;
      if (actor404(m, this.actor, m.e1)) want = 404;
      else if (!grants(this.actor, "guest.import")) want = 403;
      else if (this.actor === "other") want = 404;
      else if (m.events.get(m.e1) !== "active") want = 409;
      else if (job.undone) want = 409;
      const send = () => as(this.actor).call("POST", `/api/imports/${job.id}/undo`);
      const answers = this.twice ? await Promise.all([send(), send()]) : [await send()];
      if (want !== 200) {
        for (const r of answers) expectStatus(label, r, want);
        return { refused: true };
      }
      const ok = answers.filter((r) => r.status === 200);
      if (ok.length !== 1) fail(`${label}: an undo sent twice at once must land exactly once`, answers.map(brief).join(" | "));
      for (const r of answers.filter((x) => x.status !== 200)) {
        expectStatus(label, r, 409);
        if (r.data?.error !== "already_undone") fail(`${label}: the second undo`, brief(r));
      }
      const removable = [...m.guests.values()].filter((g) => g.importJob === job.id && !g.deleted && g.version === 1);
      if (ok[0].data.removed !== removable.length) fail(`${label}: rows removed`, `${ok[0].data.removed}, model ${removable.length}`);
      job.undone = true;
      for (const g of removable) {
        g.deleted = true;
        g.version += 1;
      }
      const [afterRows] = await rowsOf(guestsOfA(m));
      const removedIds = new Set(removable.map((g) => g.id));
      const beforeById = new Map(before.guests.map((g) => [g[0], JSON.stringify(g)]));
      for (const row of afterRows) {
        if (removedIds.has(row[0])) continue;
        if (beforeById.get(row[0]) !== JSON.stringify(row)) fail(`${label}: the undo changed a row it does not remove`, row[0]);
      }
      held("an import's undo removes exactly its untouched rows and changes nothing else");
      return {};
    });
  }
  toString() {
    return `UndoImport(${this.actor}, job #${this.pick}${this.twice ? ", twice at once" : ""})`;
  }
}

class OtherOrganisation {
  constructor(op, pick) {
    Object.assign(this, { op, pick });
  }
  check(m) {
    return m.guests.size > 0;
  }
  async run(m) {
    const g = pickGuest(m, this.pick);
    const job = m.jobs[0]?.id ?? "none";
    const requests = {
      readEvent: ["GET", `/api/events/${g.eventId}`],
      readList: ["GET", `/api/events/${g.eventId}/guests`],
      patch: ["PATCH", `/api/guests/${g.id}`, { version: g.version, changes: { notes: "من جهة أخرى" } }],
      remove: ["DELETE", `/api/guests/${g.id}`, { version: g.version }],
      close: ["POST", `/api/events/${g.eventId}/status`, { action: "close" }],
      place: ["POST", `/api/events/${m.e1}/seating/place`, { zoneId: m.zoneId, items: [{ guestId: g.id, version: 0 }], allowOver: true }],
      addGuest: ["POST", `/api/events/${g.eventId}/guests`, { name: inventedName() }],
      undo: ["POST", `/api/imports/${job}/undo`],
      narrow: ["PUT", `/api/members/${memberId("manager")}/events`, { events: "all" }],
      readSeating: ["GET", `/api/events/${m.e1}/seating`],
      cardLinks: ["POST", `/api/events/${g.eventId}/card/links`, { guestIds: [g.id] }],
    };
    const label = this.toString();
    await act(
      m,
      label,
      async () => {
        const [method, path, body] = requests[this.op];
        const r = await as("other").call(method, path, body);
        if (r.status !== 404 && !(this.op === "cardLinks" && r.status === 429))
          fail(`${label}: another organisation's id answered ${r.status}, not 404`, brief(r));
        held("another organisation's ids answer 404 and change nothing");
        return { refused: true };
      },
      { refusal: true },
    );
  }
  toString() {
    return `OtherOrganisation(${this.op}, #${this.pick})`;
  }
}

const commandArbs = [
  fc.tuple(actorArb, fc.nat(30), changeArb, fc.boolean(), fc.boolean()).map((a) => new PatchGuest(...a)),
  fc.tuple(actorArb, fc.boolean(), fc.integer({ min: 1, max: 3 })).map((a) => new AddGuest(...a)),
  fc.tuple(actorArb, fc.nat(30), fc.boolean()).map((a) => new DeleteOrRestore(...a)),
  fc.tuple(actorArb, fc.boolean(), fc.constantFrom("close", "reopen")).map((a) => new SetEventStatus(...a)),
  fc
    .tuple(fc.array(changeArb, { minLength: 1, maxLength: 3 }), fc.nat(8), fc.boolean(), fc.option(fc.nat(30)))
    .map((a) => new CloseBetweenWrites(...a)),
  fc.constantFrom("all", "E1", "E2", "both").map((c) => new NarrowManager(c)),
  fc.tuple(actorArb, fc.nat(30), fc.boolean(), fc.boolean()).map((a) => new Place(...a)),
  fc.tuple(actorArb, fc.nat(30), fc.boolean()).map((a) => new Unplace(...a)),
  fc.tuple(fc.nat(30), fc.nat(30), fc.boolean()).map((a) => new PlaceTogether(...a)),
  fc.tuple(fc.boolean(), fc.integer({ min: 0, max: 5 }), fc.boolean()).map((a) => new Answer(...a)),
  fc.tuple(actorArb, fc.integer({ min: 1, max: 3 })).map((a) => new Import(...a)),
  fc.tuple(actorArb, fc.nat(5), fc.boolean()).map((a) => new UndoImport(...a)),
  fc
    .tuple(
      fc.constantFrom(
        "readEvent",
        "readList",
        "patch",
        "remove",
        "close",
        "place",
        "addGuest",
        "undo",
        "narrow",
        "readSeating",
        "cardLinks",
      ),
      fc.nat(30),
    )
    .map((a) => new OtherOrganisation(...a)),
];

let linkSender = 0;
async function newWorld() {
  const e1 = await newEvent("admin", "فحص الثوابت: الفعالية الأولى");
  const e2 = await newEvent("admin", "فحص الثوابت: الفعالية الثانية");
  const eb = await newEvent("other", "فحص الثوابت: فعالية جهة أخرى");
  const narrowed = await as("admin").call("PUT", `/api/members/${memberId("manager")}/events`, { events: [e1] });
  if (narrowed.status !== 200) throw new Error(`narrow the manager: ${brief(narrowed)}`);
  const g1 = await newGuest("admin", e1, 2);
  const g2 = await newGuest("admin", e1, 1);
  const g3 = await newGuest("admin", e2, 1);
  await newGuest("other", eb, 1);
  const hall = await as("admin").call("POST", `/api/events/${e1}/halls`, { name: "قاعة الفحص", seats: 10 });
  if (hall.status !== 201) throw new Error(`hall: ${brief(hall)}`);
  const zone = await as("admin").call("POST", `/api/events/${e1}/halls/${hall.data.hall.id}/zones`, {
    name: "منطقة الفحص",
    seats: ZONE_SEATS,
    numbering: { prefix: "", from: 1, to: ZONE_SEATS },
  });
  if (zone.status !== 201) throw new Error(`zone: ${brief(zone)}`);
  const sender = linkSender++ % 2 ? "manager" : "admin";
  const links = await retryLimited(() => as(sender).call("POST", `/api/events/${e1}/card/links`, { guestIds: [g1] }));
  if (links.status !== 200 || !links.data.links?.[g1]) throw new Error(`card link: ${brief(links)}`);
  const token = links.data.links[g1].split("/").pop();
  const [s1, s2] = await Promise.all([e1, e2].map(async (id) => (await sql(`SELECT status FROM event WHERE id = '${id}'`))[0][0][0]));
  const m = {
    e1,
    e2,
    eventIds: [e1, e2],
    events: new Map([
      [e1, s1],
      [e2, s2],
    ]),
    scope: [e1],
    guests: new Map([
      [g1, guestModel(g1, e1, 2, 1)],
      [g2, guestModel(g2, e1, 1, 1)],
      [g3, guestModel(g3, e2, 1, 1)],
    ]),
    places: new Map(),
    zoneId: zone.data.zone.id,
    linkGuest: g1,
    allotment: 2,
    token,
    guestClient: new CheckedClient(),
    answersUsed: 0,
    jobs: [],
    overAllowed: false,
    statusLine: new Map(),
  };
  if (s1 !== "active" || s2 !== "active") throw new Error(`a new event starts as ${s1} and ${s2}, the model expects active`);
  return { model: m, real: {} };
}

const { check, end } = proofs();
const started = Date.now();
await setUpAccounts();
console.log(`accounts ready in ${((Date.now() - started) / 1000).toFixed(1)} s`);
const property = fc.asyncProperty(fc.commands(commandArbs, { maxCommands: MAX_COMMANDS, size: "max" }), async (cmds) => {
  await fc.asyncModelRun(newWorld, cmds);
});
const result = await fc.check(property, {
  numRuns: RUNS,
  ...(SEED === undefined ? {} : { seed: SEED }),
  ...(PATH === undefined ? {} : { path: PATH }),
  interruptAfterTimeLimit: TIME_LIMIT_MS,
  markInterruptAsFailure: false,
});
const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log(
  `${result.numRuns} runs of up to ${MAX_COMMANDS} commands each (${commandsRun} commands sent) in ${seconds} s (seed ${result.seed})`,
);
if (workerRestarted) {
  console.log("PROBLEM  the local Worker restarted mid-request (its source changed under it): nothing is proven, run the check again");
  process.exit(2);
}
if (result.failed) {
  const failing = result.counterexample?.[0];
  check(false, "the model and the Worker disagree", `seed ${result.seed}, path ${result.counterexamplePath}`);
  console.log(`      shrunk commands: ${failing ? [...failing].map(String).join(", ") : "none"}`);
  console.log(`      ${String(result.errorInstance?.message ?? result.error).split("\n")[0]}`);
  console.log(`      replay: node scripts/invariants-check.mjs ${BASE} --seed ${result.seed} --path ${result.counterexamplePath}`);
  end();
}
if (!result.numRuns) {
  check(false, "no generated run completed");
  end();
}
for (const [name, n] of tally) check(true, name, `${n} checks`);
check(true, `${result.numRuns} generated runs held every invariant${result.interrupted ? " (stopped at the time limit)" : ""}`);
end();
