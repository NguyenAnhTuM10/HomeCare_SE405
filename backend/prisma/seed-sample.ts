/**
 * Dữ liệu mẫu cho staging: `pnpm db:sample`, script deploy gọi sau mỗi lần cập nhật khi SEED_SAMPLE_DATA=true.
 * Chỉ nạp một lần cho mỗi database: nạp xong thì ghi dấu vào audit log, deploy lần sau thấy dấu là giữ nguyên những gì
 * nhóm đã thử trên staging. Khác `pnpm db:seed`, lệnh đó dựng lại địa chỉ, thiết bị và lịch mẫu mỗi lần chạy.
 */
import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { assertSampleDataAllowed } from '../src/common/config/deploy-env';
import { PrismaClient } from '../src/generated/prisma/client';

assertSampleDataAllowed(process.env);

const LOADED = 'database.sample_data_loaded';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

/** Chạy script seed có sẵn trong tiến trình riêng; `execArgv` giữ đúng trình nạp TypeScript đang dùng. */
function run(file: string) {
  const args = [...process.execArgv, join(__dirname, file)];
  const { status } = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (status !== 0) throw new Error(`${file} thất bại, lần deploy sau sẽ nạp lại`);
}

async function main() {
  if (await prisma.auditLog.findFirst({ where: { action: LOADED } })) {
    console.warn('Dữ liệu mẫu đã nạp từ trước, giữ nguyên.');
    return;
  }
  run('seed.ts');
  run('seed-demo.ts');
  await prisma.auditLog.create({ data: { action: LOADED, entityType: 'database' } });
  console.warn('Đã nạp dữ liệu mẫu.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
