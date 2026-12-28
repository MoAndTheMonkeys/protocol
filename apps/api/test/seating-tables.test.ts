import { describe, expect, it } from "vitest";
import { setup, type Hall, type Zone } from "./seatingApp.ts";

describe("a run of tables changed at once", () => {
  it("is one write: a failure at table 101 of 200 leaves every table and the hall as they were", async () => {
    const x = setup();
    const h = await x.tablesHall(200, 5);
    x.raw.exec("CREATE TRIGGER forced BEFORE UPDATE ON zone WHEN OLD.table_no = 101 BEGIN SELECT RAISE(ABORT, 'forced failure'); END");
    const r = await x.call("PATCH", `/halls/${h.id}/tables`, {
      from: 1,
      to: 200,
      seats: 6,
      label: "كبار الشخصيات",
      seen: x.seenOf(h.zones),
    });
    expect(r.status).toBe(500);
    const after = x.tables(h.id);
    expect(after.filter((z) => z.seats !== 5 || z.label !== null || z.version !== 1)).toEqual([]);
    expect(x.hallRow(h.id)?.seats).toBe(1000);
  });

  it("changes 200 tables and the hall's seats together when nothing fails", async () => {
    const x = setup();
    const h = await x.tablesHall(200, 5);
    const r = await x.call("PATCH", `/halls/${h.id}/tables`, { from: 1, to: 200, seats: 6, seen: x.seenOf(h.zones) });
    expect(r.status).toBe(200);
    expect(r.body.updated).toHaveLength(200);
    expect(x.hallRow(h.id)?.seats).toBe(1200);
  });
});

describe("a table's seats and a placement at the same time", () => {
  it("a placement planned before the table shrank does not land", async () => {
    const x = setup();
    const h = await x.tablesHall(1, 10);
    const z = h.zones[0]!;
    x.hooks.beforeBatch = async () => {
      expect((await x.call("PATCH", `/zones/${z.id}`, { version: 1, seats: 5 })).status).toBe(200);
    };
    const p = await x.place(z.id, "g1", ["10"]);
    expect(p.status).toBe(409);
    expect(x.livePlaces()).toEqual([]);
  });

  it("a shrink checked before a guest took seat 10 does not land", async () => {
    const x = setup();
    const h = await x.tablesHall(1, 10);
    const z = h.zones[0]!;
    x.hooks.beforeBatch = async () => {
      expect((await x.place(z.id, "g1", ["10"])).status).toBe(200);
    };
    const r = await x.call("PATCH", `/zones/${z.id}`, { version: 1, seats: 5 });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("numbering_in_use");
    expect(x.tables(h.id)[0]?.seats).toBe(10);
  });

  it("an open hall's block is held to the same check", async () => {
    const x = setup();
    const hall = (await x.call("POST", "/halls", { name: "قاعة مفتوحة", seats: 100 })).body.hall as Hall;
    const block = (
      await x.call("POST", `/halls/${hall.id}/zones`, { name: "كبار الشخصيات", seats: 10, numbering: { prefix: "A", from: 1, to: 10 } })
    ).body.zone as Zone;
    x.hooks.beforeBatch = async () => {
      expect((await x.place(block.id, "g1", ["A10"])).status).toBe(200);
    };
    const r = await x.call("PATCH", `/zones/${block.id}`, { version: 1, seats: 5, numbering: { prefix: "A", from: 1, to: 5 } });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("numbering_in_use");
  });

  it("a shrink below the guests placed meanwhile asks for the confirm", async () => {
    const x = setup();
    const h = await x.tablesHall(1, 3, { numbered: false });
    const z = h.zones[0]!;
    expect((await x.place(z.id, "g1")).status).toBe(200);
    x.hooks.beforeBatch = async () => {
      expect((await x.place(z.id, "g2")).status).toBe(200);
    };
    const r = await x.call("PATCH", `/zones/${z.id}`, { version: 1, seats: 1 });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("seats_below_held");
    expect(x.tables(h.id)[0]?.seats).toBe(3);
  });
});

describe("deleting a tables hall", () => {
  it("deletes a hall of 200 empty tables", async () => {
    const x = setup();
    const h = await x.tablesHall(200, 5);
    const r = await x.call("DELETE", `/halls/${h.id}`, { version: h.version });
    expect(r.status).toBe(200);
    expect(x.hallRow(h.id)).toBeUndefined();
    expect(x.tables(h.id)).toEqual([]);
  });

  it("asks first, then takes the guests of a 200-table hall off the board with their history lines", async () => {
    const x = setup();
    const h = await x.tablesHall(200, 5);
    expect((await x.place(h.zones[149]!.id, "g1")).status).toBe(200);
    expect((await x.place(h.zones[2]!.id, "g2")).status).toBe(200);
    const ask = await x.call("DELETE", `/halls/${h.id}`, { version: h.version });
    expect(ask.status).toBe(409);
    expect(ask.body).toMatchObject({ error: "hall_in_use", guests: 2 });
    const r = await x.call("DELETE", `/halls/${h.id}`, { version: h.version, confirm: true });
    expect(r.status).toBe(200);
    expect(r.body.unplaced).toBe(2);
    expect(x.livePlaces()).toEqual([]);
    const lines = x.raw
      .prepare("SELECT guest_id AS g, old_value AS v FROM activity WHERE field = 'placement' AND new_value IS NULL ORDER BY guest_id")
      .all();
    expect(lines.map((l) => l.g)).toEqual(["g1", "g2"]);
    expect(String(lines[0]!.v)).toContain("طاولة 150");
  });

  it("does not delete a hall where a guest was seated at a table added after it was read", async () => {
    const x = setup();
    const h = await x.tablesHall(1, 5);
    x.hooks.beforeBatch = async () => {
      const add = await x.call("POST", `/halls/${h.id}/tables`, { count: 1, seats: 5 });
      expect(add.status).toBe(201);
      expect((await x.place(add.body.zones[0].id, "g1")).status).toBe(200);
    };
    const r = await x.call("DELETE", `/halls/${h.id}`, { version: h.version });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: "hall_in_use", guests: 1 });
    expect(x.hallRow(h.id)).toBeDefined();
    expect(x.livePlaces()).toHaveLength(1);
  });

  it("with the confirm, also takes off the guest seated at a table added after it was read", async () => {
    const x = setup();
    const h = await x.tablesHall(1, 5);
    x.hooks.beforeBatch = async () => {
      const add = await x.call("POST", `/halls/${h.id}/tables`, { count: 1, seats: 5 });
      expect((await x.place(add.body.zones[0].id, "g1")).status).toBe(200);
    };
    const r = await x.call("DELETE", `/halls/${h.id}`, { version: h.version, confirm: true });
    expect(r.status).toBe(200);
    expect(r.body.unplaced).toBe(1);
    expect(x.hallRow(h.id)).toBeUndefined();
    expect(x.livePlaces()).toEqual([]);
  });

  it("serves every read and write of a 200-table hall within D1's 100 parameters", async () => {
    const x = setup();
    const h = await x.tablesHall(200, 5);
    for (let i = 0; i < 6; i++) expect((await x.place(h.zones[i * 30]!.id, `g${i + 1}`)).status).toBe(200);
    expect((await x.call("GET", "/halls")).status).toBe(200);
    expect((await x.call("GET", "/seating")).status).toBe(200);
    expect((await x.call("GET", `/door?hallId=${h.id}`)).status).toBe(200);
    expect(
      (await x.call("PATCH", `/halls/${h.id}/tables`, { from: 1, to: 200, label: "ضيوف", seen: x.seenOf(x.tables(h.id)) })).status,
    ).toBe(200);
    expect(
      (await x.call("PATCH", `/halls/${h.id}/tables`, { from: 1, to: 200, seats: 4, confirm: true, seen: x.seenOf(x.tables(h.id)) }))
        .status,
    ).toBe(200);
    const hall = x.hallRow(h.id)!;
    expect((await x.call("PATCH", `/halls/${h.id}`, { version: hall.version, name: hall.name, tableWord: "مجموعة" })).status).toBe(200);
    expect(x.tables(h.id).every((z) => z.name === `مجموعة ${z.no}`)).toBe(true);
  });
});

describe("the hall's seats under concurrent writes", () => {
  it("a rename and a table's new seats keep the hall at its tables' sum, in either order", async () => {
    for (const first of ["resize", "rename"] as const) {
      const x = setup();
      const h = await x.tablesHall(2, 10);
      const resize = () => x.call("PATCH", `/zones/${h.zones[0]!.id}`, { version: 1, seats: 20 });
      const rename = () => x.call("PATCH", `/halls/${h.id}`, { version: h.version, name: "القاعة الكبرى" });
      x.hooks.beforeBatch = async () => {
        expect((await (first === "resize" ? resize() : rename())).status).toBe(200);
      };
      expect((await (first === "resize" ? rename() : resize())).status).toBe(200);
      expect(x.hallRow(h.id)?.seats).toBe(30);
      expect(x.sum(h.id)).toBe(30);
    }
  });

  it("an add and a resize never take a hall past 20,000 seats, in either order", async () => {
    for (const first of ["resize", "add"] as const) {
      const x = setup();
      const h = await x.tablesHall(4, 4950);
      const resize = () => x.call("PATCH", `/zones/${h.zones[0]!.id}`, { version: 1, seats: 5000 });
      const add = () => x.call("POST", `/halls/${h.id}/tables`, { count: 1, seats: 200 });
      x.hooks.beforeBatch = async () => {
        expect((await (first === "resize" ? resize() : add())).status).toBeLessThan(300);
      };
      const r = await (first === "resize" ? add() : resize());
      expect(r.status).toBe(400);
      expect(r.body.error).toBe("hall_too_big");
      expect(x.sum(h.id)).toBeLessThanOrEqual(20_000);
      expect(x.hallRow(h.id)?.seats).toBe(x.sum(h.id));
    }
  });
});

describe("table numbers", () => {
  it("are never given again after the highest table is deleted", async () => {
    for (const n of [2, 32]) {
      const x = setup();
      const h = await x.tablesHall(n, 5);
      const last = h.zones.at(-1)!;
      expect((await x.call("DELETE", `/zones/${last.id}`, { version: last.version })).status).toBe(200);
      const add = await x.call("POST", `/halls/${h.id}/tables`, { count: 1, seats: 5 });
      expect(add.status).toBe(201);
      expect(add.body.zones[0].tableNo).toBe(n + 1);
    }
  });
});

describe("the hall's word and runs under concurrent edits", () => {
  it("a word change and a custom rename never leave two tables with one name, in either order", async () => {
    for (const first of ["rename", "word"] as const) {
      const x = setup();
      const h = await x.tablesHall(3, 5);
      const t2 = h.zones[1]!;
      const rename = () => x.call("PATCH", `/zones/${t2.id}`, { version: t2.version, name: "مجموعة 1" });
      const word = () => x.call("PATCH", `/halls/${h.id}`, { version: h.version, tableWord: "مجموعة" });
      x.hooks.beforeBatch = async () => {
        expect((await (first === "rename" ? rename() : word())).status).toBe(200);
      };
      const r = await (first === "rename" ? word() : rename());
      expect(r.status).toBe(409);
      const names = x.tables(h.id).map((z) => z.name);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it("two renames to one name at once: the second is refused", async () => {
    const x = setup();
    const h = await x.tablesHall(3, 5);
    const [, t2, t3] = h.zones;
    x.hooks.beforeBatch = async () => {
      expect((await x.call("PATCH", `/zones/${t2!.id}`, { version: 1, name: "طاولة العريس" })).status).toBe(200);
    };
    const r = await x.call("PATCH", `/zones/${t3!.id}`, { version: 1, name: "طاولة العريس" });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("name_taken");
    expect(x.tables(h.id).map((z) => z.name)).toEqual(["طاولة 1", "طاولة العريس", "طاولة 3"]);
  });

  it("a table deleted while a guest is seated at it stays, and the answer says it is in use", async () => {
    const x = setup();
    const h = await x.tablesHall(2, 5);
    const z = h.zones[1]!;
    x.hooks.beforeBatch = async () => {
      expect((await x.place(z.id, "g1")).status).toBe(200);
    };
    const r = await x.call("DELETE", `/zones/${z.id}`, { version: 1 });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: "zone_in_use", guests: 1 });
    expect(x.tables(h.id)).toHaveLength(2);
    expect(x.hallRow(h.id)?.seats).toBe(10);
  });

  it("reports what the run itself changed, even when a teammate changes a table right after", async () => {
    const x = setup();
    const h = await x.tablesHall(3, 5);
    const t3 = h.zones[2]!;
    x.hooks.afterBatch = async () => {
      expect((await x.call("PATCH", `/zones/${t3.id}`, { version: 2, label: "إعلام" })).status).toBe(200);
    };
    const r = await x.call("PATCH", `/halls/${h.id}/tables`, { from: 1, to: 3, label: "كبار الشخصيات", seen: x.seenOf(h.zones) });
    expect(r.status).toBe(200);
    expect(r.body.stale).toEqual([]);
    expect((r.body.updated as Zone[]).map((z) => [z.tableNo, z.label])).toEqual([
      [1, "كبار الشخصيات"],
      [2, "كبار الشخصيات"],
      [3, "كبار الشخصيات"],
    ]);
  });

  it("leaves alone a table a teammate changed after the page was read, and says so", async () => {
    const x = setup();
    const h = await x.tablesHall(3, 5);
    const t3 = h.zones[2]!;
    expect((await x.call("PATCH", `/zones/${t3.id}`, { version: 1, label: "إعلام" })).status).toBe(200);
    const r = await x.call("PATCH", `/halls/${h.id}/tables`, { from: 1, to: 3, label: "كبار الشخصيات", seen: x.seenOf(h.zones) });
    expect(r.status).toBe(200);
    expect(r.body.stale).toEqual([3]);
    expect(x.tables(h.id).map((z) => z.label)).toEqual(["كبار الشخصيات", "كبار الشخصيات", "إعلام"]);
  });

  it("answers 409 with the current tables when every table of the run changed since", async () => {
    const x = setup();
    const h = await x.tablesHall(2, 5);
    for (const z of h.zones) expect((await x.call("PATCH", `/zones/${z.id}`, { version: 1, label: "إعلام" })).status).toBe(200);
    const r = await x.call("PATCH", `/halls/${h.id}/tables`, { from: 1, to: 2, label: "كبار الشخصيات", seen: x.seenOf(h.zones) });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: "stale", stale: [1, 2] });
    expect((r.body.current as Zone[]).map((z) => z.label)).toEqual(["إعلام", "إعلام"]);
  });
});

describe("a hall's name and word", () => {
  it("can be renamed and given a new word after its last table is deleted", async () => {
    const x = setup();
    const h = await x.tablesHall(1, 5);
    expect((await x.call("DELETE", `/zones/${h.zones[0]!.id}`, { version: 1 })).status).toBe(200);
    const rename = await x.call("PATCH", `/halls/${h.id}`, { version: h.version, name: "قاعة فارغة" });
    expect(rename.status).toBe(200);
    const word = await x.call("PATCH", `/halls/${h.id}`, { version: rename.body.hall.version, tableWord: "مجموعة" });
    expect(word.status).toBe(200);
  });

  it("refuses a word that is not text, at creation and later", async () => {
    const x = setup();
    const made = await x.call("POST", "/halls", { name: "قاعة", tables: { count: 2, seats: 5, word: { x: 1 } } });
    expect(made.status).toBe(400);
    expect(made.body.error).toBe("word_required");
    const h = await x.tablesHall(1, 5);
    const r = await x.call("PATCH", `/halls/${h.id}`, { version: h.version, tableWord: { x: 1 } });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("word_required");
    expect(x.hallRow(h.id)?.word).toBe("طاولة");
  });

  it("tells omitted seats from an explicit null on an open hall", async () => {
    const x = setup();
    const made = await x.call("POST", "/halls", { name: "قاعة مفتوحة", seats: 300 });
    const h = made.body.hall as Hall;
    const nulled = await x.call("PATCH", `/halls/${h.id}`, { version: h.version, seats: null });
    expect(nulled.status).toBe(400);
    expect(nulled.body.error).toBe("seats_invalid");
    const r = await x.call("PATCH", `/halls/${h.id}`, { version: h.version, name: "قاعة الندوات" });
    expect(r.status).toBe(200);
    expect(r.body.hall.seats).toBe(300);
  });
});

describe("the hall's English word", () => {
  it("is Table for «طاولة», Group for «مجموعة», and follows a new word", async () => {
    const x = setup();
    const a = await x.tablesHall(1, 5);
    expect(a.tableWordEn).toBe("Table");
    const b = await x.tablesHall(1, 5, { word: "مجموعة" });
    expect(b.tableWordEn).toBe("Group");
    const r = await x.call("PATCH", `/halls/${a.id}`, { version: a.version, tableWord: "مجموعة" });
    expect(r.body.hall.tableWordEn).toBe("Group");
    const own = await x.call("PATCH", `/halls/${a.id}`, { version: r.body.hall.version, tableWordEn: "Circle" });
    expect(own.body.hall.tableWordEn).toBe("Circle");
  });
});

describe("adding tables while the hall changes", () => {
  it("an add and a word change: the tables never keep the old word, in either order", async () => {
    for (const first of ["word", "add"] as const) {
      const x = setup();
      const h = await x.tablesHall(2, 5);
      const word = () => x.call("PATCH", `/halls/${h.id}`, { version: h.version, tableWord: "مجموعة" });
      const add = () => x.call("POST", `/halls/${h.id}/tables`, { count: 1, seats: 5 });
      x.hooks.beforeBatch = async () => {
        expect((await (first === "word" ? word() : add())).status).toBeLessThan(300);
      };
      const r = await (first === "word" ? add() : word());
      expect(r.status, "the add tries once more on the hall as it is then; the word change does not").toBe(first === "word" ? 201 : 409);
      const names = x.tables(h.id).map((z) => z.name);
      expect(names).toEqual(first === "word" ? ["مجموعة 1", "مجموعة 2", "مجموعة 3"] : ["طاولة 1", "طاولة 2", "طاولة 3"]);
    }
  });

  it("an add and a rename to the name the add planned: one table has it, in either order", async () => {
    for (const first of ["rename", "add"] as const) {
      const x = setup();
      const h = await x.tablesHall(2, 5);
      const rename = () => x.call("PATCH", `/zones/${h.zones[0]!.id}`, { version: 1, name: "طاولة 3" });
      const add = () => x.call("POST", `/halls/${h.id}/tables`, { count: 1, seats: 5 });
      x.hooks.beforeBatch = async () => {
        expect((await (first === "rename" ? rename() : add())).status).toBeLessThan(300);
      };
      const r = await (first === "rename" ? add() : rename());
      expect(r.status).toBe(first === "rename" ? 201 : 400);
      const names = x.tables(h.id).map((z) => z.name);
      expect(names.filter((n) => n === "طاولة 3")).toHaveLength(1);
      if (first === "rename") expect(r.body.zones.map((z: Zone) => z.name)).toEqual(["طاولة 4"]);
    }
  });

  it("two renames to spellings of one name: the second is refused, in either order", async () => {
    for (const first of ["t2", "t3"] as const) {
      const x = setup();
      const h = await x.tablesHall(3, 5);
      const [, t2, t3] = h.zones;
      const a = () => x.call("PATCH", `/zones/${t2!.id}`, { version: 1, name: "طاولة العريس" });
      const b = () => x.call("PATCH", `/zones/${t3!.id}`, { version: 1, name: "طاوله العريس" });
      x.hooks.beforeBatch = async () => {
        expect((await (first === "t2" ? a() : b())).status).toBe(200);
      };
      const r = await (first === "t2" ? b() : a());
      expect(r.status).toBe(400);
      expect(r.body.error).toBe("name_taken");
      expect(x.tables(h.id).filter((z) => z.name.endsWith("العريس"))).toHaveLength(1);
    }
  });

  it("passes over a default name a renamed table has, and a clash names the table that has the name", async () => {
    const x = setup();
    const h = await x.tablesHall(2, 5);
    expect((await x.call("PATCH", `/zones/${h.zones[0]!.id}`, { version: 1, name: "طاولة 3" })).status).toBe(200);
    const add = await x.call("POST", `/halls/${h.id}/tables`, { count: 1, seats: 5 });
    expect(add.status).toBe(201);
    expect(add.body.zones.map((z: Zone) => [z.tableNo, z.name])).toEqual([[4, "طاولة 4"]]);
    const clash = await x.call("PATCH", `/zones/${h.zones[1]!.id}`, { version: 1, name: "طاوله 3" });
    expect(clash.status).toBe(400);
    expect(clash.body).toMatchObject({ error: "name_taken", taken: { no: 1, name: "طاولة 3" } });
    const word = await x.call("PATCH", `/halls/${h.id}`, { version: h.version, tableWord: "مجموعة" });
    expect(word.status).toBe(200);
    expect((await x.call("PATCH", `/zones/${h.zones[1]!.id}`, { version: 2, name: "طاولة 3" })).body).toMatchObject({
      error: "name_taken",
      taken: { no: 1 },
    });
  });

  it("a numbered hall keeps numbered seats for tables added after its last table is deleted", async () => {
    const x = setup();
    const h = await x.tablesHall(1, 5, { numbered: true });
    expect((await x.call("DELETE", `/zones/${h.zones[0]!.id}`, { version: 1 })).status).toBe(200);
    const add = await x.call("POST", `/halls/${h.id}/tables`, { count: 1, seats: 4 });
    expect(add.status).toBe(201);
    expect(add.body.zones[0].numbering).toEqual({ prefix: "", from: 1, to: 4 });
  });

  it("takes the word «constructor» as any other word", async () => {
    const x = setup();
    const r = await x.call("POST", "/halls", { name: "قاعة", tables: { count: 2, seats: 5, word: "constructor" } });
    expect(r.status).toBe(201);
    expect(r.body.hall.tableWordEn).toBeNull();
    const h = await x.tablesHall(1, 5);
    expect((await x.call("PATCH", `/halls/${h.id}`, { version: h.version, tableWord: "toString" })).status).toBe(200);
  });
});

describe("deleting a table and moving its guests", () => {
  it("does not move guests into a table deleted meanwhile, in either order", async () => {
    for (const first of ["target", "source"] as const) {
      const x = setup();
      const h = await x.tablesHall(2, 5);
      const [t1, t2] = h.zones;
      expect((await x.place(t1!.id, "g1")).status).toBe(200);
      const delTarget = () => x.call("DELETE", `/zones/${t2!.id}`, { version: 1 });
      const delSource = () => x.call("DELETE", `/zones/${t1!.id}`, { version: 1, moveTo: t2!.id });
      x.hooks.beforeBatch = async () => {
        expect((await (first === "target" ? delTarget() : delSource())).status).toBe(200);
      };
      const r = await (first === "target" ? delSource() : delTarget());
      expect(r.status).toBe(409);
      const at = x.placeOf("g1")!;
      expect(x.tables(h.id).map((z) => z.id)).toContain(at.zoneId);
      expect(r.body.error).toBe(first === "target" ? "target_gone" : "zone_in_use");
    }
  });

  it("asks first when the guests do not fit the table they move to, and goes over with the confirm", async () => {
    const x = setup();
    x.guest("p6", 6);
    x.guest("p7", 7);
    const h = await x.tablesHall(2, 10, { numbered: false });
    const [t1, t2] = h.zones;
    expect((await x.place(t1!.id, "p6")).status).toBe(200);
    expect((await x.place(t2!.id, "p7")).status).toBe(200);
    const ask = await x.call("DELETE", `/zones/${t1!.id}`, { version: 1, moveTo: t2!.id });
    expect(ask.status).toBe(409);
    expect(ask.body).toMatchObject({ error: "over_capacity", sessions: [{ sessionId: null, free: 3, need: 6 }] });
    expect(x.placeOf("p6")?.zoneId).toBe(t1!.id);
    const r = await x.call("DELETE", `/zones/${t1!.id}`, {
      version: 1,
      moveTo: t2!.id,
      allowOver: { from: t1!.id, to: t2!.id, sessions: ask.body.sessions },
    });
    expect(r.status).toBe(200);
    expect(r.body.moved).toBe(1);
    expect(x.placeOf("p6")?.zoneId).toBe(t2!.id);
  });

  it("gives moved guests the lowest free seat numbers at a numbered table, with the numbers in the history line", async () => {
    const x = setup();
    x.guest("p2", 2);
    const h = await x.tablesHall(2, 5);
    const [t1, t2] = h.zones;
    expect((await x.place(t1!.id, "p2")).status).toBe(200);
    expect((await x.place(t2!.id, "g1", ["1"])).status).toBe(200);
    const r = await x.call("DELETE", `/zones/${t1!.id}`, { version: 1, moveTo: t2!.id });
    expect(r.status).toBe(200);
    expect(JSON.parse(x.placeOf("p2")!.seatNos)).toEqual(["2", "3"]);
    const line = x.raw
      .prepare("SELECT new_value AS v FROM activity WHERE guest_id = 'p2' AND field = 'placement' ORDER BY at DESC, rowid DESC")
      .get() as { v: string };
    expect(line.v).toContain("طاولة 2 (2 3)");
  });

  it("checks the room again in the write: a guest seated at the target meanwhile stops the move, in either order", async () => {
    for (const first of ["place", "move"] as const) {
      const x = setup();
      x.guest("p2", 2);
      x.guest("q2", 2);
      const h = await x.tablesHall(2, 3, { numbered: false });
      const [t1, t2] = h.zones;
      expect((await x.place(t1!.id, "p2")).status).toBe(200);
      const seat = () => x.place(t2!.id, "q2");
      const move = () => x.call("DELETE", `/zones/${t1!.id}`, { version: 1, moveTo: t2!.id });
      x.hooks.beforeBatch = async () => {
        expect((await (first === "place" ? seat() : move())).status).toBe(200);
      };
      const r = await (first === "place" ? move() : seat());
      expect(r.status).toBe(409);
      const held = x.livePlaces().filter((p) => p.zoneId === t2!.id).length;
      expect(held).toBe(1);
    }
  });

  it("checks the seat numbers again in the write: a seat taken at the target meanwhile stops the move", async () => {
    const x = setup();
    x.guest("p2", 2);
    const h = await x.tablesHall(2, 5);
    const [t1, t2] = h.zones;
    expect((await x.place(t1!.id, "p2")).status).toBe(200);
    x.hooks.beforeBatch = async () => {
      expect((await x.place(t2!.id, "g1", ["2"])).status).toBe(200);
    };
    const r = await x.call("DELETE", `/zones/${t1!.id}`, { version: 1, moveTo: t2!.id });
    expect(r.status).toBe(409);
    expect(x.placeOf("p2")?.zoneId).toBe(t1!.id);
  });
});

describe("a run and the tables the page showed", () => {
  it("lists a table deleted before the run was read as left alone", async () => {
    const x = setup();
    const h = await x.tablesHall(3, 5);
    expect((await x.call("DELETE", `/zones/${h.zones[2]!.id}`, { version: 1 })).status).toBe(200);
    const r = await x.call("PATCH", `/halls/${h.id}/tables`, { from: 1, to: 3, label: "كبار الشخصيات", seen: x.seenOf(h.zones) });
    expect(r.status).toBe(200);
    expect((r.body.updated as Zone[]).map((z) => z.tableNo)).toEqual([1, 2]);
    expect(r.body.stale).toEqual([3]);
  });

  it("lists a table added in the run since the page was read as left alone", async () => {
    const x = setup();
    const h = await x.tablesHall(2, 5);
    expect((await x.call("POST", `/halls/${h.id}/tables`, { count: 1, seats: 5 })).status).toBe(201);
    const r = await x.call("PATCH", `/halls/${h.id}/tables`, { from: 1, to: 3, label: "كبار الشخصيات", seen: x.seenOf(h.zones) });
    expect(r.status).toBe(200);
    expect(r.body.stale).toEqual([3]);
    expect(x.tables(h.id).map((z) => z.label)).toEqual(["كبار الشخصيات", "كبار الشخصيات", null]);
  });

  it("refuses a snapshot that is not a list of tables", async () => {
    const x = setup();
    const h = await x.tablesHall(2, 5);
    const r = await x.call("PATCH", `/halls/${h.id}/tables`, { from: 1, to: 2, label: "x", seen: { [h.zones[0]!.id]: 1 } });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("version_required");
  });
});

describe("reads of halls and tables", () => {
  for (const path of ["/halls", "/seating"]) {
    it(`${path} reads the hall and its tables at one moment, even when a resize lands between two reads`, async () => {
      const x = setup();
      const h = await x.tablesHall(1, 10);
      x.hooks.beforeRead = (sqlText) => {
        if (!/from "zone"/i.test(sqlText)) return;
        x.hooks.beforeRead = null;
        x.raw.exec(`UPDATE zone SET seats = 20, version = version + 1 WHERE hall_id = '${h.id}'`);
        x.raw.exec(`UPDATE hall SET seats = 20 WHERE id = '${h.id}'`);
      };
      const r = await x.call("GET", path);
      expect(r.status).toBe(200);
      const hall = (r.body.halls as Hall[]).find((y) => y.id === h.id)!;
      expect(hall.seats).toBe(hall.zones.reduce((n, z) => n + z.seats, 0));
    });
  }
});

describe("two placements on one numbered seat", () => {
  it("only one guest gets seat 4, in either order", async () => {
    for (const first of ["g1", "g2"] as const) {
      const x = setup();
      const h = await x.tablesHall(1, 10);
      const z = h.zones[0]!;
      const other = first === "g1" ? "g2" : "g1";
      x.hooks.beforeBatch = async () => {
        expect((await x.place(z.id, first, ["4"])).status).toBe(200);
      };
      const r = await x.place(z.id, other, ["4"]);
      expect(r.status).toBe(409);
      const holders = x
        .livePlaces()
        .filter((p) => (JSON.parse(p.seatNos) as string[]).includes("4"))
        .map((p) => p.guestId);
      expect(holders).toEqual([first]);
    }
  });

  it("two placements given seats by the server do not share one", async () => {
    const x = setup();
    const h = await x.tablesHall(1, 10);
    const z = h.zones[0]!;
    x.hooks.beforeBatch = async () => {
      expect((await x.place(z.id, "g1")).status).toBe(200);
    };
    const r = await x.place(z.id, "g2");
    expect(r.status).toBe(409);
    const nos = x.livePlaces().flatMap((p) => JSON.parse(p.seatNos) as string[]);
    expect(new Set(nos).size).toBe(nos.length);
  });
});
