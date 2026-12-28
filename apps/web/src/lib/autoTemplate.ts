import type { AutoTemplateRef } from "./invites.ts";

export function automaticTemplate({
  choice,
  suggested,
}: {
  choice: AutoTemplateRef | undefined;
  suggested: AutoTemplateRef;
}): AutoTemplateRef {
  return choice === undefined ? suggested : choice;
}
