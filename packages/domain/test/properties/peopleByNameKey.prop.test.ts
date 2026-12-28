import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PeopleByNameKey, matchPerson, nameKey, type PersonKeys } from "../../src/index.ts";
import { RUNS } from "./gen.ts";

const fewNames = fc.constantFrom("خالد بن تجريب", "فهد بن ناصر", "ريم بنت حمد", "سارة علي", "").map(nameKey);
const fewPhones = fc.option(fc.constantFrom("0520990001", "0520990002", "0520990003"), { nil: null });
const fewEntities = fc.option(fc.constantFrom("هيئة تجريبية", "شركة النموذج", "جامعة تجريبية"), { nil: null });

const person = (id: number) =>
  fc
    .record({ nameKey: fewNames, phone: fewPhones, phone2: fewPhones, entity: fewEntities })
    .map((p): PersonKeys => ({ id: `p${id}`, ...p }));
const directory = fc.integer({ min: 0, max: 12 }).chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => person(i))));
const input = fc.record({ nameKey: fewNames, phone: fewPhones, entity: fewEntities });

describe("matching against the directory indexed by name key", () => {
  it("decides every guest exactly as matching against the whole directory does", () => {
    fc.assert(
      fc.property(directory, input, fc.subarray(Array.from({ length: 12 }, (_, i) => `p${i}`)), (people, guest, onEventIds) => {
        const onEvent = new Set(onEventIds);
        expect(new PeopleByNameKey(people).match(guest, onEvent)).toEqual(matchPerson(guest, people, onEvent));
      }),
      RUNS,
    );
  });

  it("finds a person added after the index was made", () => {
    const index = new PeopleByNameKey();
    index.add({ id: "late", nameKey: nameKey("خالد بن تجريب"), phone: "0520990001", entity: null });
    expect(index.match({ nameKey: nameKey("خالد بن تجريب"), phone: "0520990001", entity: null })).toEqual({
      personId: "late",
      by: "phone",
    });
  });
});
