import type { QueryClient } from "@tanstack/react-query";
import { scrubText, scrubUrl } from "@protocol/domain";

let started = false;

const MAX_HELD_ERRORS = 20;
const LONGEST_WAIT_FOR_FIRST_SCREEN_MS = 15_000;
const REPORTER_TRIES = 3;
const REPORTER_RETRY_MS = 5_000;
const held: unknown[] = [];
const holdError = (e: ErrorEvent) => void (held.length < MAX_HELD_ERRORS && held.push(e.error ?? new Error(e.message)));
const holdRejection = (e: PromiseRejectionEvent) => void (held.length < MAX_HELD_ERRORS && held.push(e.reason));

export function holdLoadErrors(): void {
  window.addEventListener("error", holdError);
  window.addEventListener("unhandledrejection", holdRejection);
}

function stopHolding(): unknown[] {
  window.removeEventListener("error", holdError);
  window.removeEventListener("unhandledrejection", holdRejection);
  return held.splice(0);
}

const afterPaint = (longestMs: number) =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, 0));
    setTimeout(resolve, longestMs);
  });

export function afterFirstScreen(qc: QueryClient, longestMs = LONGEST_WAIT_FOR_FIRST_SCREEN_MS): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(finish, longestMs);
    const unsubscribe = qc.getQueryCache().subscribe(() => qc.isFetching() === 0 && finish());
    if (qc.isFetching() === 0) finish();
  }).then(() => afterPaint(longestMs));
}

export async function startMonitoring(
  dsn: string | null | undefined,
  environment: string | undefined,
  firstScreen: () => Promise<void>,
  load: () => Promise<typeof import("./reporter.ts")> = () => import("./reporter.ts"),
  retryMs = REPORTER_RETRY_MS,
) {
  if (!dsn || started) return;
  started = true;
  await firstScreen();
  let sentry: typeof import("./reporter.ts") | null = null;
  for (let tries = 0; !sentry && tries < REPORTER_TRIES; tries++) {
    if (tries) await new Promise((r) => setTimeout(r, retryMs));
    sentry = await load().catch(() => null);
  }
  if (!sentry) {
    started = false;
    return;
  }
  const url = (v: unknown) => scrubUrl(String(v));
  const earlier = stopHolding();
  sentry.init({
    dsn,
    environment: environment ?? "production",
    tunnel: "/api/monitoring",
    tracesSampleRate: 0,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      genAI: { inputs: false, outputs: false },
      queues: false,
      stackFrameVariables: false,
    },
    beforeBreadcrumb(b) {
      if (b.category?.startsWith("ui.") || b.category === "console") return null;
      const data: Record<string, unknown> = {};
      for (const k of ["url", "from", "to"]) if (b.data?.[k] !== undefined) data[k] = url(b.data[k]);
      for (const k of ["method", "status_code"]) if (b.data?.[k] !== undefined) data[k] = b.data[k];
      return { ...b, message: b.message ? scrubText(b.message) : b.message, data };
    },
    beforeSend(event) {
      for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = scrubText(ex.value);
      if (event.message) event.message = scrubText(event.message);
      if (event.request) event.request = { url: event.request.url ? url(event.request.url) : undefined };
      if (event.transaction) event.transaction = url(event.transaction);
      delete event.user;
      delete event.extra;
      return event;
    },
  });
  for (const error of earlier) sentry.captureException(error);
}
