import { Injectable } from '@nestjs/common';
import { quoteRequestSchema } from '@homecare/shared';
import type { z } from 'zod';
import { CatalogService } from '../../catalog';
import type { AiSchema } from '../client/ai-provider.port';
import type { AssistantTool, ToolContext, ToolOutput } from './assistant-tool';

/** The very schema of `POST /quotes`, so the model can ask for nothing the quote screen could not */
const argsSchema = quoteRequestSchema;

/** The same quote as `POST /quotes` (one formula for every channel); the app shows it as a QUOTE card */
@Injectable()
export class GetQuoteTool implements AssistantTool<z.infer<typeof argsSchema>> {
  readonly name = 'get_quote';
  readonly description =
    'Báo giá một dịch vụ theo công thức của hệ thống: giá dịch vụ, phí nền tảng, giảm giá và tổng. Luôn dùng công cụ này cho mọi con số tiền, không tự tính. Dịch vụ sửa chữa (REPAIR) bắt buộc có urgencyId; dịch vụ vệ sinh không dùng urgencyId.';
  readonly parameters: AiSchema = {
    type: 'object',
    properties: {
      serviceId: { type: 'string', description: 'Id dịch vụ lấy từ search_services' },
      addOnIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Id các dịch vụ cộng thêm lấy từ get_service_options (chỉ dịch vụ vệ sinh)',
      },
      urgencyId: {
        type: 'string',
        description: 'Id mức khẩn cấp lấy từ get_service_options (bắt buộc với sửa chữa)',
      },
      voucherCode: { type: 'string', description: 'Mã voucher khách cung cấp' },
    },
    required: ['serviceId'],
  };
  readonly argsSchema = argsSchema;

  constructor(private readonly catalog: CatalogService) {}

  async execute(context: ToolContext, args: z.infer<typeof argsSchema>): Promise<ToolOutput> {
    // `booking` is the part of the result that booking needs to store a snapshot; the quote itself is the rest
    const { booking, ...quote } = await this.catalog.quote(
      args,
      undefined,
      undefined,
      context.userId,
    );
    const serviceTitle = booking.service.title;
    return {
      result: { serviceTitle, ...quote },
      card: { type: 'QUOTE', serviceTitle, quote },
    };
  }
}
