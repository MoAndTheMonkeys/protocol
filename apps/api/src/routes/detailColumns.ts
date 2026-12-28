import type { DetailDef } from "@protocol/domain";

export const detailColumns = (d: Pick<DetailDef, "labelAr" | "labelEn" | "kind" | "choices" | "required" | "show">) => ({
  labelAr: d.labelAr,
  labelEn: d.labelEn,
  kind: d.kind,
  choices: JSON.stringify(d.choices),
  required: d.required,
  showList: d.show.list,
  showFilter: d.show.filter,
  showImport: d.show.import,
  showReport: d.show.report,
});
