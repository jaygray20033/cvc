import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { PrismaClient } from '@prisma/client';
import { z } from 'zod';

import {
  type ProvisionAccountSpec,
  provisionAccountSpecSchema,
  type ProvisionedAccountResult,
  provisionInitialAccounts,
  VALID_ADMIN_GROUPS,
} from '../src/admin/admin-bootstrap.helpers';

export { type ProvisionAccountSpec, type ProvisionedAccountResult, provisionInitialAccounts };

const provisionConfigSchema = z.object({
  appUrl: z.string().url().optional(),
  reissueToken: z.boolean().optional().default(false),
  accounts: z.array(provisionAccountSpecSchema).min(1).max(100),
});

function parseCliInput(argv: string[], env: NodeJS.ProcessEnv) {
  const getArg = (flag: string): string | undefined => {
    const idx = argv.indexOf(flag);
    return idx >= 0 ? argv[idx + 1] : undefined;
  };

  const configPath = getArg('--config');
  if (configPath) {
    const raw = JSON.parse(readFileSync(resolve(process.cwd(), configPath), 'utf8')) as unknown;
    return provisionConfigSchema.parse(raw);
  }

  if (env.PROVISION_ACCOUNTS_JSON) {
    const parsedJson = JSON.parse(env.PROVISION_ACCOUNTS_JSON) as unknown;
    if (Array.isArray(parsedJson)) {
      return provisionConfigSchema.parse({
        appUrl: env.APP_URL,
        reissueToken: argv.includes('--reissue-token'),
        accounts: parsedJson,
      });
    }
    return provisionConfigSchema.parse(parsedJson);
  }

  const email = getArg('--email');
  const role = getArg('--role') as ProvisionAccountSpec['role'] | undefined;
  const displayName = getArg('--name');
  if (!email || !role || !displayName) {
    throw new Error(
      'Usage: tsx scripts/provision-initial-accounts.ts --config <accounts.json> OR --email <email> --role <admin|sales|inspector|supplier> --name "<Full Name>" [--admin-groups admin_ops,admin_finance] [--supplier-name "<Factory>" --supplier-country CN]',
    );
  }

  const adminGroupsRaw = getArg('--admin-groups');
  const adminGroups = adminGroupsRaw
    ? (adminGroupsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean) as Array<(typeof VALID_ADMIN_GROUPS)[number]>)
    : undefined;

  const supplierName = getArg('--supplier-name');
  const supplier = supplierName
    ? {
        code: getArg('--supplier-code'),
        name: supplierName,
        country: getArg('--supplier-country') ?? 'CN',
        province: getArg('--supplier-province'),
        contactPhone: getArg('--supplier-phone'),
      }
    : undefined;

  return provisionConfigSchema.parse({
    appUrl: getArg('--app-url') ?? env.APP_URL,
    reissueToken: argv.includes('--reissue-token'),
    accounts: [
      {
        email,
        displayName,
        role,
        adminGroups,
        supplier,
      },
    ],
  });
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const config = parseCliInput(process.argv.slice(2), process.env);
    const provisioned = await provisionInitialAccounts(prisma, config.accounts, {
      appUrl: config.appUrl,
      reissueToken: config.reissueToken,
    });
    console.log(JSON.stringify({ count: provisioned.length, accounts: provisioned }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
