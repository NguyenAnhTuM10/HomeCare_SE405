import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EmbeddingProvider } from '../client/embedding-provider.port';
import { chunkPolicyDocument } from '../domain/policy-document';
import type { PolicyRepository } from '../repository/policy.repository';
import { PolicyIndexer } from './policy-indexer.service';

describe('PolicyIndexer', () => {
  let directory: string;
  let embeddings: { embedDocuments: jest.Mock; embedQuery: jest.Mock };
  let policies: { indexedHashes: jest.Mock; replaceAll: jest.Mock };
  let indexer: PolicyIndexer;

  const cancel = '# Hủy lịch\n\n## Phí hủy\nMiễn phí trước 2 giờ.\n\n## Đổi lịch\nĐổi trong app.';
  const warranty = '# Bảo hành\n\n## Thời hạn\nBảy ngày.';

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'policies-'));
    await writeFile(join(directory, 'huy.md'), cancel);
    await writeFile(join(directory, 'bao-hanh.md'), warranty);
    await writeFile(join(directory, 'README.md'), '# Cách viết\n\n## Quy ước\nKhông chỉ mục.');
    await writeFile(join(directory, 'ghi-chu.txt'), 'không phải markdown');
    embeddings = {
      embedDocuments: jest
        .fn()
        .mockImplementation((docs: unknown[]) => Promise.resolve(docs.map((_, i) => [i, 1]))),
      embedQuery: jest.fn(),
    };
    policies = {
      indexedHashes: jest.fn().mockResolvedValue([]),
      replaceAll: jest.fn().mockResolvedValue(undefined),
    };
    indexer = new PolicyIndexer(
      embeddings as unknown as EmbeddingProvider,
      policies as unknown as PolicyRepository,
    );
  });
  afterEach(() => rm(directory, { recursive: true, force: true }));

  it('indexes every "## " section of the .md files except README.md, embedding the heading with its text', async () => {
    const result = await indexer.index(directory);

    expect(result).toEqual({ documents: 2, chunks: 3, changed: true });
    expect(embeddings.embedDocuments).toHaveBeenCalledWith([
      { title: 'Bảo hành', text: 'Thời hạn\n\nBảy ngày.' },
      { title: 'Hủy lịch', text: 'Phí hủy\n\nMiễn phí trước 2 giờ.' },
      { title: 'Hủy lịch', text: 'Đổi lịch\n\nĐổi trong app.' },
    ]);
    const [rows] = policies.replaceAll.mock.calls[0] as [
      Array<{ source: string; embedding: number[] }>,
    ];
    expect(rows.map(({ source, embedding }) => [source, embedding])).toEqual([
      ['bao-hanh.md', [0, 1]],
      ['huy.md', [1, 1]],
      ['huy.md', [2, 1]],
    ]);
  });

  it('does nothing when the documents are the same as the index', async () => {
    policies.indexedHashes.mockResolvedValue(
      [
        ...chunkPolicyDocument('bao-hanh.md', warranty),
        ...chunkPolicyDocument('huy.md', cancel),
      ].map((chunk) => chunk.hash),
    );

    expect(await indexer.index(directory)).toEqual({ documents: 2, chunks: 3, changed: false });
    expect(embeddings.embedDocuments).not.toHaveBeenCalled();
    expect(policies.replaceAll).not.toHaveBeenCalled();
  });

  it('rebuilds the index when a section was removed', async () => {
    const hashes = chunkPolicyDocument('huy.md', cancel).map((chunk) => chunk.hash);
    policies.indexedHashes.mockResolvedValue([...hashes, 'removed-section']);

    expect((await indexer.index(directory)).changed).toBe(true);
    expect(policies.replaceAll).toHaveBeenCalled();
  });

  it('refuses a folder with nothing to index', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'policies-empty-'));
    try {
      await expect(indexer.index(empty)).rejects.toThrow(/Không có mục/);
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });
});
