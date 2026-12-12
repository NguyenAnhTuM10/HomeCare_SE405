import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { BookingQueryService } from '../../booking';
import type { AiSchema } from '../client/ai-provider.port';
import type { AssistantTool, ToolContext, ToolOutput } from './assistant-tool';

const MAX_BOOKINGS = 10;

const argsSchema = z
  .object({
    tab: z.enum(['upcoming', 'active', 'done', 'cancelled']).default('upcoming'),
    limit: z.number().int().min(1).max(MAX_BOOKINGS).default(5),
  })
  .strict();

/** The signed-in customer's own bookings, the same list as "Lịch của tôi"; the app shows a BOOKINGS card */
@Injectable()
export class GetMyBookingsTool implements AssistantTool<z.infer<typeof argsSchema>> {
  readonly name = 'get_my_bookings';
  readonly description =
    'Xem các lịch đặt của chính khách đang chat: trạng thái, giờ hẹn, tổng tiền. Tab: upcoming (sắp tới), active (đang thực hiện), done (đã xong), cancelled (đã hủy).';
  readonly parameters: AiSchema = {
    type: 'object',
    properties: {
      tab: {
        type: 'string',
        enum: ['upcoming', 'active', 'done', 'cancelled'],
        description: 'Nhóm lịch cần xem, mặc định upcoming',
      },
      limit: {
        type: 'integer',
        description: `Số lịch tối đa, từ 1 đến ${MAX_BOOKINGS}, mặc định 5`,
      },
    },
  };
  readonly argsSchema = argsSchema;

  constructor(private readonly bookings: BookingQueryService) {}

  async execute(context: ToolContext, args: z.infer<typeof argsSchema>): Promise<ToolOutput> {
    const { items } = await this.bookings.listOwned(context.userId, args);
    return {
      // The address stays out of what the provider receives; only the card carries it, for the customer's own screen
      result: {
        bookings: items.map(({ address: _address, ...booking }) => booking),
      },
      card: { type: 'BOOKINGS', items },
    };
  }
}
