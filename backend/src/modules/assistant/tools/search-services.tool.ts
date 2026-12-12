import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ServiceDomain, type AssistantServiceItem } from '@homecare/shared';
import { CatalogService } from '../../catalog';
import type { AiSchema } from '../client/ai-provider.port';
import type { AssistantTool, ToolOutput } from './assistant-tool';

const argsSchema = z.object({ domain: z.enum(ServiceDomain).optional() }).strict();

/** Lists the services on sale; the app shows them as a SERVICES card */
@Injectable()
export class SearchServicesTool implements AssistantTool<z.infer<typeof argsSchema>> {
  readonly name = 'search_services';
  readonly description =
    'Liệt kê các dịch vụ HomeCare đang bán (id, tên, giá gốc, thời lượng). Dùng khi khách hỏi có dịch vụ gì hoặc cần id dịch vụ để báo giá.';
  readonly parameters: AiSchema = {
    type: 'object',
    properties: {
      domain: {
        type: 'string',
        enum: Object.values(ServiceDomain),
        description:
          'Nhóm dịch vụ: CLEANING (vệ sinh), REPAIR (sửa chữa), APPLIANCE (thiết bị gia dụng). Bỏ trống để lấy tất cả.',
      },
    },
  };
  readonly argsSchema = argsSchema;

  constructor(private readonly catalog: CatalogService) {}

  async execute(_context: unknown, args: z.infer<typeof argsSchema>): Promise<ToolOutput> {
    const services = await this.catalog.listServices(args.domain);
    const items: AssistantServiceItem[] = services.map((service) => ({
      id: service.id,
      domain: service.domain,
      title: service.title,
      subtitle: service.subtitle,
      basePrice: service.basePrice,
      durationMin: service.durationMin,
      responseLabel: service.responseLabel,
    }));
    return { result: { services: items }, card: { type: 'SERVICES', items } };
  }
}
