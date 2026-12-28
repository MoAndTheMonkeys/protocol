export const env = { BETTER_AUTH_URL: "http://127.0.0.1:1", BETTER_AUTH_SECRET: "unit-test-only-not-a-secret-000000000000" } as Record<
  string,
  unknown
>;
export const waitUntil = (p: Promise<unknown>) => void p.catch(() => undefined);
