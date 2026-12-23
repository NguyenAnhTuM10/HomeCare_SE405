/**
 * HC-114: `pnpm db:bootstrap` — dùng cho DB production trắng (sau `prisma migrate deploy`).
 * Từ chối secret mặc định khi NODE_ENV=production nhờ validateEnv + resolveBootstrapInput.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { validateEnv } from '../src/common/config/env.schema';
import {
  bootstrapDatabase,
  resolveBootstrapInput,
} from '../src/common/bootstrap/bootstrap-database';
import { PrismaClient } from '../src/generated/prisma/client';

async function main(): Promise<void> {
  const env = validateEnv(process.env);
  const input = resolveBootstrapInput(process.env);
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
  });
  try {
    const result = await bootstrapDatabase(prisma, input);
    console.log(
      JSON.stringify({
        message: 'Bootstrap completed',
        adminCreated: result.adminCreated,
        adminEmail: input.adminEmail,
        services: result.services,
        deviceTypes: result.deviceTypes,
      }),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
