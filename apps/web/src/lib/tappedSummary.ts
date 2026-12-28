export function letGoOfTappedSummary({ detail, target }: Pick<MouseEvent, "detail" | "target">) {
  const tapped = detail > 0;
  if (tapped && target instanceof Element) target.closest("summary")?.blur();
}
