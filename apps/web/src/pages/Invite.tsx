import { useEffect, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isRole, type Branding } from "@protocol/domain";
import { t } from "../strings.ts";
import { api, ApiError } from "../lib/api.ts";
import { authClient } from "../lib/auth-client.ts";
import { applyBranding } from "../lib/brand.ts";
import type { Me } from "../lib/data.ts";
import { navigate } from "../lib/router.ts";
import { Notice, useAction } from "../kit.tsx";
import { Screenful } from "../ui.tsx";
import { AuthFrame } from "./AuthFrame.tsx";
import { SignIn } from "./SignIn.tsx";

type InviteInfo = {
  orgName: string;
  branding: Branding;
  role: string | null;
  status: string;
  expired: boolean;
  signedIn: boolean;
  emailMatches: boolean | null;
  emailHint: string;
};

const isUnconfirmed = (code: unknown) => typeof code === "string" && code.startsWith("EMAIL_VERIFICATION_REQUIRED");

export function Invite({ id, me }: { id: string; me: Me | undefined }) {
  const qc = useQueryClient();
  const info = useQuery({
    queryKey: ["invite", id, me?.user?.id ?? null],
    queryFn: () => api<InviteInfo>(`/api/invitations/${id}`),
    retry: false,
  });
  const act = useAction((e) => (e instanceof ApiError && isUnconfirmed(e.body.error) ? t.inviteConfirmFirst : t.errorGeneric));
  const accept = async () => {
    await api(`/api/invitations/${id}/accept`, { method: "POST", body: {} });
    await qc.invalidateQueries();
    navigate("/", { replace: true });
  };
  const returnToApp = info.data?.status === "accepted" && info.data.emailMatches === true && Boolean(me?.org);
  useEffect(() => {
    if (returnToApp) navigate("/", { replace: true });
    else applyBranding(info.data?.branding);
  }, [info.data?.branding, returnToApp]);

  if (info.isLoading || returnToApp) return <Screenful />;
  if (info.error)
    return <AuthFrame title={info.error instanceof ApiError && info.error.status === 404 ? t.inviteMissing : t.errorGeneric} />;
  const d = info.data!;
  const invited = t.inviteTo(d.orgName, isRole(d.role) ? t.role[d.role] : "");
  const page = (sub: string, children?: ReactNode) => (
    <AuthFrame title={t.inviteTitle} logo={d.branding.logo} sub={sub}>
      {children}
    </AuthFrame>
  );
  if (d.status === "canceled") return page(t.inviteCancelled);
  if (d.status !== "pending")
    return page(
      t.inviteUsed,
      <a className="btn block" href="/">
        {t.signIn}
      </a>,
    );
  if (d.expired) return page(t.inviteExpired);
  if (!me?.user)
    return <SignIn title={d.orgName} logo={d.branding.logo} sub={`${invited} ${t.inviteFor(d.emailHint)}`} after={() => info.refetch()} />;
  return page(
    invited,
    <>
      {d.emailMatches === false && <Notice tone="warn">{t.inviteWrongEmail}</Notice>}
      {act.error && <Notice tone="err">{act.error}</Notice>}
      {d.emailMatches ? (
        <button type="button" className="btn primary block" disabled={act.busy} onClick={() => void act.run(accept)}>
          {t.inviteAccept}
        </button>
      ) : (
        <button
          type="button"
          className="btn block"
          onClick={async () => {
            await authClient.signOut();
            await qc.invalidateQueries();
          }}
        >
          {t.signOut}
        </button>
      )}
    </>,
  );
}
