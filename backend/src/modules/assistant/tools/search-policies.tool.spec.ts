import type { EmbeddingProvider } from '../client/embedding-provider.port';
import type { PolicyMatch, PolicyRepository } from '../repository/policy.repository';
import { POLICY_MIN_SCORE, POLICY_SEARCH_LIMIT, SearchPoliciesTool } from './search-policies.tool';

describe('SearchPoliciesTool', () => {
  const match = (section: string, score: number): PolicyMatch => ({
    source: 'huy-va-doi-lich.md',
    title: 'Hủy và đổi lịch hẹn',
    section,
    content: `Nội dung ${section}`,
    score,
  });

  let embeddings: { embedDocuments: jest.Mock; embedQuery: jest.Mock };
  let policies: { nearest: jest.Mock };
  let tool: SearchPoliciesTool;

  beforeEach(() => {
    embeddings = { embedDocuments: jest.fn(), embedQuery: jest.fn().mockResolvedValue([0.5, 0.5]) };
    policies = { nearest: jest.fn() };
    tool = new SearchPoliciesTool(
      embeddings as unknown as EmbeddingProvider,
      policies as unknown as PolicyRepository,
    );
  });

  it('gives the passages close enough to the question, with their source', async () => {
    policies.nearest.mockResolvedValue([
      match('Phí hủy', 0.81),
      match('Đổi lịch', POLICY_MIN_SCORE),
      match('Bảo hành', POLICY_MIN_SCORE - 0.01),
    ]);

    const output = await tool.execute(
      { userId: 'u-1' },
      tool.argsSchema.parse({ query: ' phí hủy ' }),
    );

    expect(embeddings.embedQuery).toHaveBeenCalledWith('phí hủy');
    expect(policies.nearest).toHaveBeenCalledWith([0.5, 0.5], POLICY_SEARCH_LIMIT);
    expect(output).toEqual({
      result: {
        passages: [
          { source: 'Hủy và đổi lịch hẹn, mục "Phí hủy"', content: 'Nội dung Phí hủy' },
          { source: 'Hủy và đổi lịch hẹn, mục "Đổi lịch"', content: 'Nội dung Đổi lịch' },
        ],
      },
    });
  });

  it('tells the model to hand off when nothing is close enough', async () => {
    policies.nearest.mockResolvedValue([match('Bảo hành', 0.3)]);

    const { result } = await tool.execute({ userId: 'u-1' }, { query: 'giá vàng hôm nay' });

    expect(result.passages).toEqual([]);
    expect(result.note).toContain('chuyển nhân viên');
  });

  it('accepts only a short query', () => {
    expect(() => tool.argsSchema.parse({ query: '' })).toThrow();
    expect(() => tool.argsSchema.parse({ query: 'x'.repeat(501) })).toThrow();
    expect(() => tool.argsSchema.parse({ query: 'phí', userId: 'u-2' })).toThrow();
  });
});
