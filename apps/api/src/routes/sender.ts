import { Hono } from "hono";
import type { AppEnv } from "../context.ts";
import { exports } from "./sender/exports.ts";
import { answerImports } from "./sender/answerImports.ts";
import { answerWords } from "./sender/answerWords.ts";

export const sender = new Hono<AppEnv>();
for (const part of [exports, answerImports, answerWords]) sender.route("/", part);
