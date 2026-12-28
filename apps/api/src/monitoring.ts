import { captureMessage } from "@sentry/cloudflare";
import type { Breadcrumb, CloudflareOptions, ErrorEvent } from "@sentry/cloudflare";
import { scrubText, scrubUrl } from "@protocol/domain";
import type { Env } from "./env.ts";
import { isTransientDbError } from "./transient.ts";

const NOTHING_EXTRA = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  databaseQueryData: false,
  genAI: { inputs: false, outputs: false },
  queues: false,
  stackFrameVariables: false,
} satisfies NonNullable<CloudflareOptions["dataCollection"]>;

function scrubCrumb(b: Breadcrumb): Breadcrumb | null {
  const out: Breadcrumb = { ...b };
  if (out.message) out.message = scrubText(out.message);
  if (out.data) {
    const data: Record<string, unknown> = {};
    for (const k of ["url", "method", "status_code", "from", "to"]) {
      const v = out.data[k];
      if (v === undefined) continue;
      data[k] = k === "url" || k === "from" || k === "to" ? scrubUrl(String(v)) : v;
    }
    out.data = data;
  }
  return out;
}

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.message === "d1_busy" && event.level === "warning") {
    return {
      type: event.type,
      event_id: event.event_id,
      timestamp: event.timestamp,
      environment: event.environment,
      platform: event.platform,
      message: "d1_busy",
      level: "warning",
      tags: { route: event.tags?.route, ref: event.tags?.ref },
    };
  }
  for (const ex of event.exception?.values ?? []) ex.value = "[hidden]";
  if (event.message) event.message = "[hidden]";
  if (event.request) event.request = { method: event.request.method, url: event.request.url ? scrubUrl(event.request.url) : undefined };
  if (event.transaction) event.transaction = scrubUrl(event.transaction);
  delete event.user;
  delete event.extra;
  event.breadcrumbs = (event.breadcrumbs ?? []).map(scrubCrumb).filter((b): b is Breadcrumb => b !== null);
  return event;
}

const BUSY_WINDOW_MS = 60_000;
const BUSY_PER_WINDOW = 5;
const busyReports = new Map<string, number>();

export function reportDbBusy(routeTemplate: string, ref: string): void {
  const now = Date.now();
  for (const [key, at] of busyReports) {
    if (now - at >= BUSY_WINDOW_MS) busyReports.delete(key);
  }
  if (busyReports.has(routeTemplate) || busyReports.size >= BUSY_PER_WINDOW) return;
  busyReports.set(routeTemplate, now);
  captureMessage("d1_busy", { level: "warning", tags: { route: routeTemplate, ref } });
}

export function reportScheduledDbBusy(error: unknown, route: string): boolean {
  if (!isTransientDbError(error)) return false;
  const ref = crypto.randomUUID().slice(0, 8);
  console.error("busy", ref, route);
  reportDbBusy(route, ref);
  return true;
}

export function sentryOptions(env: Env): CloudflareOptions | undefined {
  if (!env.SENTRY_DSN) return undefined;
  return {
    dsn: env.SENTRY_DSN,
    environment: env.ENVIRONMENT ?? "production",
    dataCollection: NOTHING_EXTRA,
    tracesSampleRate: 0,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubCrumb,
  };
}
