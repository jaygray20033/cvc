// P4.32 — renders a PARTICIPATION contract template (mẫu P5.4 lives in the
// contract_templates table; the row seeded by migration
// 20261130140000_p4c_participation_sign_pay is the current default).
// Placeholders use {{name}}. Unknown placeholders stay visible so a template
// edit cannot silently drop data from a signed agreement.

export type ContractVariables = Record<string, string | number | null | undefined>;

export function renderContractTemplate(content: string, vars: ContractVariables): string {
  return content.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) => {
    const value = vars[key];
    if (value === undefined || value === null || value === '') return match;
    return String(value);
  });
}

// Group digits the Vietnamese way: 1200000 -> 1.200.000.
export function formatVnd(value: number | string): string {
  const rounded = Math.round(Number(value));
  if (!Number.isFinite(rounded)) return String(value);
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function formatDateVn(value: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(value.getDate())}/${pad(value.getMonth() + 1)}/${value.getFullYear()}`;
}
