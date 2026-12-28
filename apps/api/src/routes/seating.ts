import { Hono } from "hono";
import type { AppEnv } from "../context.ts";
import { halls } from "./seating/halls.ts";
import { tables } from "./seating/tables.ts";
import { zones } from "./seating/zones.ts";
import { removeZone } from "./seating/removeZone.ts";
import { places } from "./seating/places.ts";
import { board } from "./seating/board.ts";
import { door } from "./seating/door.ts";
import { arrivals } from "./seating/arrivals.ts";

export const seating = new Hono<AppEnv>();
for (const part of [halls, tables, zones, removeZone, places, board, door, arrivals]) seating.route("/", part);
