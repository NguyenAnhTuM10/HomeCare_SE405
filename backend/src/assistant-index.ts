import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AssistantIndexRootModule } from './assistant-index.module';
import { PolicyIndexer } from './modules/assistant';

/**
 * Builds the search index of docs/policies/ for the support bot (HC-95). Run from the repo root after changing a
 * policy: `pnpm assistant:index` (needs `pnpm infra:up`, `pnpm db:migrate` and AI_API_KEY in backend/.env).
 */
async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AssistantIndexRootModule, {
    logger: ['error', 'warn'],
  });
  try {
    // dist/assistant-index.js → <repo>/docs/policies
    const directory = resolve(__dirname, '..', '..', 'docs', 'policies');
    const result = await app.get(PolicyIndexer).index(directory);
    process.stdout.write(
      result.changed
        ? `Đã chỉ mục ${result.chunks} mục từ ${result.documents} tài liệu trong ${directory}\n`
        : `Không có thay đổi: ${result.chunks} mục từ ${result.documents} tài liệu đã có trong chỉ mục\n`,
    );
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
