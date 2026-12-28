import { createAuthClient } from "better-auth/react";
import { organizationClient, twoFactorClient } from "better-auth/client/plugins";
import { allowEarly } from "./api.ts";

export const endsSession = (url: string | URL): boolean =>
  /\/api\/auth\/(sign-out|revoke-sessions)$/.test(new URL(url, "http://app").pathname);

export const authClient = createAuthClient({
  basePath: "/api/auth",
  fetchOptions: {
    onSuccess: ({ request }) => {
      if (endsSession(request.url)) allowEarly(null);
    },
  },
  plugins: [
    organizationClient(),
    twoFactorClient({
      onTwoFactorRedirect() {
        window.location.assign("/two-factor");
      },
    }),
  ],
});
