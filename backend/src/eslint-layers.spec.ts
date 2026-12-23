// Kiểm thử ranh giới service và repository theo module-layout.md (C10).
// Chạy Node ngoài Jest để ESLint nạp cấu hình ESM thật ở gốc monorepo.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { ESLint } from 'eslint';

const queries = [
  'export class Example { read() { return this.prisma.booking.findFirst(); } }',
  'export function write(tx) { return tx.repairQuote.create({}); }',
  'export function read(prisma) { return prisma.booking.findUnique({}); }',
];
const cases = ['booking', 'catalog', 'resale'].flatMap((moduleName) => {
  const base = 'backend/src/modules/' + moduleName;
  const service = base + '/service/example.ts';
  return [
    ...queries.map((code) => ({ filePath: service, code, errors: 1 })),
    {
      filePath: service,
      code: 'export class Example { run() { return this.prisma.$transaction(() => {}); } }',
      errors: 0,
    },
    ...['repository/example.ts', 'service/example.spec.ts', 'service/example.test.ts'].map(
      (path) => ({
        filePath: base + '/' + path,
        code: queries.join('\n'),
        errors: 0,
      }),
    ),
  ];
});
cases.push({
  filePath: 'backend/src/modules/identity/service/example.ts',
  code: queries.join('\n'),
  errors: 0,
});

describe('ESLint C10', () => {
  let results: ESLint.LintResult[];
  beforeAll(() => {
    const output = execFileSync(
      process.execPath,
      [
        '-e',
        `
      const { ESLint } = require('eslint');
      const eslint = new ESLint();
      const cases = JSON.parse(require('node:fs').readFileSync(0,'utf8'));
      Promise.all(cases.map(async ({code,filePath}) => {
        const [result] = await eslint.lintText(code,{filePath});
        return result;
      })).then(results => process.stdout.write(JSON.stringify(results)));
    `,
      ],
      { cwd: resolve(__dirname, '../..'), input: JSON.stringify(cases), encoding: 'utf8' },
    );
    results = JSON.parse(output);
  }, 30000);

  it.each(cases.map((entry, index) => ({ ...entry, index })))(
    '$filePath – $code',
    ({ index, errors }) => {
      const { messages } = results[index];
      // File bị bỏ qua hoặc lỗi phân tích cú pháp không chứng minh luật chạy đúng.
      expect(messages).toEqual(
        errors ? [expect.objectContaining({ ruleId: 'no-restricted-syntax', severity: 2 })] : [],
      );
    },
  );
});
