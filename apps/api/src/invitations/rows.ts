import * as s from "@protocol/db";
import { addressName } from "@protocol/domain";

export type MessageRow = typeof s.message.$inferSelect;

export const guestDisplay = (g: { honorific: string | null; name: string }) => addressName(g.honorific, g.name);
