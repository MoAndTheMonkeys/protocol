import { Hono } from "hono";
import type { AppEnv } from "../context.ts";
import { shelf } from "./library/shelf.ts";
import { eventSetup } from "./library/eventSetup.ts";
import { sessions } from "./library/sessions.ts";
import { settings } from "./library/settings.ts";

export const library = new Hono<AppEnv>();
for (const part of [shelf, eventSetup, sessions, settings]) library.route("/", part);
