// The package label and the maker's report for the same product, as one result (M6).
// The label in the shopper's hand is newer, so its verdict decides; the report can only
// raise it: an ingredient the report says conflicts, which the label doesn't list, makes
// the result at least 주의 (the recipe may have changed, or the label was misread). A
// report never makes a label result safer (user decision 2026-11-10). Each finding says
// whether it is on the label only, in the report only, or in both.
import { ingredientKey } from "./identity";
import type { Finding, Overall, Product, Verdict } from "./types";

const RANK: Record<Overall, number> = { 회피: 3, 주의: 2, "확인 불가": 1, 안전: 0 };

const keys = (p: Product) => new Set(p.items.map(ingredientKey));
const findingKey = (f: Finding) => ingredientKey({ r: f.raw, m: f.matches });

/** The label's verdict with the report's evidence added. `report` and `reportVerdict` are the
 *  maker's report judged for the same profile. */
export function combine(label: Product, labelVerdict: Verdict, report: Product, reportVerdict: Verdict): Verdict {
  const onLabel = keys(label);
  const inReport = keys(report);
  const labelFindings: Finding[] = labelVerdict.findings.map((f) =>
    f.declared || inReport.has(findingKey(f)) ? f : { ...f, source: "label" });
  // what the report says conflicts and the label doesn't list: never stronger than 주의,
  // since the label in hand doesn't show it
  const reportOnly: Finding[] = reportVerdict.findings
    .filter((f) => (f.severity === "회피" || f.severity === "주의") && !onLabel.has(findingKey(f)))
    .map((f) => ({ ...f, severity: "주의", source: "report" }));
  const overall: Overall = reportOnly.length && RANK[labelVerdict.overall] < RANK["주의"] ? "주의" : labelVerdict.overall;
  return { ...labelVerdict, overall, findings: [...labelFindings, ...reportOnly] };
}
