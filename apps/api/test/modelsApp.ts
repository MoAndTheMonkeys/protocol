import { mountMemberRoutes } from "../src/memberRoutes.ts";
import { migratedDb, type Ran } from "./standInD1.ts";
import { adminApp, jsonOrTextCaller } from "./adminApp.ts";

const MODEL_T = 1_800_000_000_000;

export function adminOfOneEvent(ran?: Ran[]) {
  const { db, raw, hooks } = migratedDb(ran);
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('o1', 'جهة', 'o1', ${MODEL_T})`);
  raw.exec(
    `INSERT INTO event (id, org_id, name_ar, status, starts_on, created_at, updated_at) VALUES ('e1', 'o1', 'حفل', 'active', '2027-01-10', ${MODEL_T}, ${MODEL_T})`,
  );
  const call = jsonOrTextCaller(mountMemberRoutes(adminApp(db)));
  const guest = (id: string, seats: number) =>
    raw.exec(
      `INSERT INTO guest (id, org_id, event_id, name, name_key, seats, status, version, created_at, updated_at) VALUES ('${id}', 'o1', 'e1', 'ضيف ${id}', 'ضيف ${id}', ${seats}, 'confirmed', 1, ${MODEL_T}, ${MODEL_T})`,
    );
  const guestRow = (id: string) =>
    raw.prepare("SELECT seats, status, version, deleted_at AS deletedAt FROM guest WHERE id = ?").get(id) as {
      seats: number;
      status: string;
      version: number;
      deletedAt: number | null;
    };
  const patchGuest = async (id: string, changes: Record<string, unknown>) =>
    call("PATCH", `/guests/${id}`, { version: guestRow(id).version, changes });
  return { db, raw, hooks, call, guest, guestRow, patchGuest };
}
