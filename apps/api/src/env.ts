export type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  TRUSTED_ORIGINS?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  ANTHROPIC_API_KEY?: string;
  SMART_IMPORT_MODEL?: string;
  SMART_IMPORT_FAKE?: string;
  AUTO_CLOCK_TEST?: string;
  ENVIRONMENT?: string;
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  MAIL_REPLY_TO?: string;
  SENTRY_DSN?: string;
  SENTRY_WEB_DSN?: string;
  PLATFORM_OWNERS?: string;
  SUPPORT_STAFF?: string;
  SUPPORT_INBOX?: string;
  CHANNEL_KEYS_SECRET?: string;
  SEND_QUEUE?: Queue<SendJob>;
  GUEST_MAIL_ONLY_TO?: string;
  FILES?: R2Bucket;
  WHATSAPP_PLATFORM_PROVIDER?: string;
  WHATSAPP_PLATFORM_KEY?: string;
  WHATSAPP_PLATFORM_PHONE_ID?: string;
  WHATSAPP_PLATFORM_APP_SECRET?: string;
  WHATSAPP_PLATFORM_VERIFY_TOKEN?: string;
  WHATSAPP_PLATFORM_WABA_ID?: string;
  WHATSAPP_PLATFORM_DISPLAY_NUMBER?: string;
};

export const runsOnLoopback = (env: Pick<Env, "BETTER_AUTH_URL">): boolean =>
  /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(env.BETTER_AUTH_URL ?? "");

export type SendJob = { orgId: string; messageId: string };
