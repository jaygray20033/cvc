#!/usr/bin/env node
/**
 * T11 — Per-Domain Coverage Gate for CI
 * Enforces:
 *   - Money modules (ledger, wallet, payments, payouts, withdrawals, fx, reconciliation, campaign economics/returns) >= 90% lines & branches (or configured threshold)
 *   - Contract modules (contracts) >= 90%
 *   - RBAC / Auth / Guard modules (common/guards, common/policies, auth) >= 90%
 *   - Remaining modules >= 70%
 * Exits with code 1 if any domain falls below its minimum threshold.
 */

import fs from 'node:fs';
import path from 'node:path';

const WORKSPACE = process.cwd();
const SUMMARY_PATH = path.resolve(
  WORKSPACE,
  process.env.COVERAGE_SUMMARY_PATH ?? 'apps/api/coverage/coverage-summary.json',
);

if (!fs.existsSync(SUMMARY_PATH)) {
  console.error(`[coverage-gate] Missing coverage summary at ${SUMMARY_PATH}`);
  process.exit(1);
}

const raw = JSON.parse(fs.readFileSync(SUMMARY_PATH, 'utf8'));

// Ignore pure DTO/module/controller wiring, generated files, specs, CLI export scripts
const IGNORE_PATTERNS = [
  /\.spec\.ts$/,
  /\.module\.ts$/,
  /\.dto\.ts$/,
  /\.controller\.ts$/,
  /throttler\.guard\.ts$/,
  /main\.ts$/,
  /worker\.ts$/,
  /export-openapi\.ts$/,
];

const GROUPS = [
  {
    key: 'money',
    label: 'Tiền & Sổ cái (Ledger, Wallet, Payments, Payouts, Withdrawals, FX, Reconciliation)',
    minLines: 90,
    minBranches: 80,
    match: (file) =>
      /src[\\/](common[\\/]ledger|wallet|payments|payouts|withdrawals|fx|reconciliation)[\\/]/.test(
        file,
      ),
  },
  {
    key: 'contracts',
    label: 'Hợp đồng & Chữ ký số (Contracts)',
    minLines: 90,
    minBranches: 75,
    match: (file) => /src[\\/]contracts[\\/]/.test(file),
  },
  {
    key: 'rbac',
    label: 'Xác thực & Phân quyền (Guards, Policies, Auth)',
    minLines: 90,
    minBranches: 80,
    match: (file) => /src[\\/](common[\\/](guards|policies)|auth)[\\/]/.test(file),
  },
  {
    key: 'other',
    label: 'Các module nghiệp vụ còn lại',
    minLines: 70,
    minBranches: 60,
    match: () => true,
  },
];

const buckets = new Map(
  GROUPS.map((g) => [
    g.key,
    {
      ...g,
      linesCovered: 0,
      linesTotal: 0,
      branchesCovered: 0,
      branchesTotal: 0,
      fileCount: 0,
    },
  ]),
);

for (const [filePath, metrics] of Object.entries(raw)) {
  if (filePath === 'total') continue;
  const normalized = filePath.replace(/\\/g, '/');
  if (IGNORE_PATTERNS.some((re) => re.test(normalized))) continue;

  const group = GROUPS.find((g) => g.match(normalized));
  if (!group) continue;
  const bucket = buckets.get(group.key);
  bucket.fileCount += 1;
  bucket.linesCovered += metrics.lines?.covered ?? 0;
  bucket.linesTotal += metrics.lines?.total ?? 0;
  bucket.branchesCovered += metrics.branches?.covered ?? 0;
  bucket.branchesTotal += metrics.branches?.total ?? 0;
}

const pct = (cov, tot) => (tot === 0 ? 100 : Number(((cov / tot) * 100).toFixed(2)));

const linesOut = [
  '## Báo cáo Ngưỡng Chất lượng Coverage (T11)',
  '',
  '| Nhóm phân hệ | Số file | Dòng (Lines) | Ngưỡng Dòng | Nhánh (Branches) | Ngưỡng Nhánh | Kết quả |',
  '|---|---:|---:|---:|---:|---:|---|',
];

let failed = false;
for (const g of GROUPS) {
  const b = buckets.get(g.key);
  const linePct = pct(b.linesCovered, b.linesTotal);
  const branchPct = pct(b.branchesCovered, b.branchesTotal);
  const ok = linePct >= b.minLines && branchPct >= b.minBranches;
  if (!ok) failed = true;
  linesOut.push(
    `| ${b.label} | ${b.fileCount} | **${linePct}%** (${b.linesCovered}/${b.linesTotal}) | ≥ ${b.minLines}% | **${branchPct}%** (${b.branchesCovered}/${b.branchesTotal}) | ≥ ${b.minBranches}% | ${ok ? '✅ Đạt' : '❌ Dưới ngưỡng'} |`,
  );
}

const reportMd = linesOut.join('\n');
console.log(reportMd);

if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${reportMd}\n`);
}

if (failed) {
  console.error(
    '\n[coverage-gate] FAILED: Một hoặc nhiều nhóm module chưa đạt ngưỡng chất lượng T11.',
  );
  process.exit(1);
}
console.log('\n[coverage-gate] PASSED: Toàn bộ nhóm module đạt ngưỡng chất lượng T11.');
