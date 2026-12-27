import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AiSchema } from '../client/ai-provider.port';
import { EMBEDDING_PROVIDER, type EmbeddingProvider } from '../client/embedding-provider.port';
import { PolicyRepository } from '../repository/policy.repository';
import type { AssistantTool, ToolContext, ToolOutput } from './assistant-tool';

/** Passages given to the model per search */
export const POLICY_SEARCH_LIMIT = 4;
/**
 * Cosine similarity under which a passage does not count as an answer. A first guess for gemini-embedding-001 at
 * 768 dimensions: check it on real questions after `pnpm assistant:index` (docs/specs/assistant.md section 13)
 */
export const POLICY_MIN_SCORE = 0.6;

const argsSchema = z.object({ query: z.string().trim().min(1).max(500) }).strict();

/**
 * Searches docs/policies/ (HC-95, RAG): cancellation, rescheduling, payment, refunds, warranty, the marketplace, using the app.
 * Returns the closest passages with their source so the answer can cite it; nothing close enough means the bot
 * does not know and hands the ticket to staff. Reads only the index, never the customer's data.
 */
@Injectable()
export class SearchPoliciesTool implements AssistantTool<z.infer<typeof argsSchema>> {
  readonly name = 'search_policies';
  readonly description =
    'Tìm trong tài liệu chính sách của HomeCare: hủy và đổi lịch, phí, thanh toán, hoàn tiền, bảo hành, khiếu nại, cách dùng app, mua bán trên Chợ, đồ cũ và kiểm định, gian hàng, Cộng đồng, tiếp thị liên kết, Ví. Trả về các đoạn liên quan kèm nguồn (tên tài liệu và mục).';
  readonly parameters: AiSchema = {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'Câu hỏi của khách, viết lại ngắn gọn bằng tiếng Việt',
      },
    },
    required: ['query'],
  };
  readonly argsSchema = argsSchema;

  constructor(
    @Inject(EMBEDDING_PROVIDER) private readonly embeddings: EmbeddingProvider,
    private readonly policies: PolicyRepository,
  ) {}

  async execute(_context: ToolContext, args: z.infer<typeof argsSchema>): Promise<ToolOutput> {
    const vector = await this.embeddings.embedQuery(args.query);
    const matches = (await this.policies.nearest(vector, POLICY_SEARCH_LIMIT)).filter(
      (match) => match.score >= POLICY_MIN_SCORE,
    );
    if (matches.length === 0) {
      return {
        result: {
          passages: [],
          note: 'Không có đoạn tài liệu nào đủ liên quan. Không tự trả lời: nói với khách là bạn chưa có thông tin này và chuyển nhân viên.',
        },
      };
    }
    return {
      result: {
        passages: matches.map(({ title, section, content }) => ({
          source: `${title}, mục "${section}"`,
          content,
        })),
      },
    };
  }
}
