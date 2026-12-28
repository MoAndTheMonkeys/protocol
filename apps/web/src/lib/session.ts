import type { QueryClient } from "@tanstack/react-query";

export const authClient = () => import("./auth-client.ts").then((m) => m.authClient);

export async function signOut(qc: QueryClient): Promise<void> {
  await (await authClient()).signOut();
  qc.clear();
  window.location.assign("/");
}
