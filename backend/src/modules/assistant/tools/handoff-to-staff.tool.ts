import { Injectable } from '@nestjs/common';
import type { SupportBotHandoffReason } from '@homecare/shared';
import { z } from 'zod';
import { AppException } from '../../../common/http/app.exception';
import type { AiSchema } from '../client/ai-provider.port';
import type { AssistantTool, ToolContext, ToolOutput } from './assistant-tool';

/** Every reason the bot may give to `SupportTicketService.handoffToStaff` */
export const SUPPORT_BOT_HANDOFF_REASONS = [
  'MONEY',
  'SAFETY',
  'CUSTOMER_REQUEST',
  'BOT_UNRESOLVED',
] as const satisfies readonly SupportBotHandoffReason[];

const argsSchema = z.object({ reason: z.enum(SUPPORT_BOT_HANDOFF_REASONS) }).strict();

/**
 * Hands the support ticket being answered to staff (HC-95). The ticket comes from the turn, never from the model.
 * The bot's reply is posted first and `SupportTicketService.handoffToStaff` runs right after it
 * (`SupportBotService`): once the ticket leaves BOT the bot can no longer post, and the customer should read why.
 */
@Injectable()
export class HandoffToStaffTool implements AssistantTool<z.infer<typeof argsSchema>> {
  readonly name = 'handoff_to_staff';
  readonly description =
    'Chuyển yêu cầu hỗ trợ này cho nhân viên HomeCare. Lý do: MONEY (tiền, thanh toán, hoàn tiền), SAFETY (an toàn), CUSTOMER_REQUEST (khách muốn gặp nhân viên), BOT_UNRESOLVED (chính sách hoặc việc không giải quyết được).';
  readonly parameters: AiSchema = {
    type: 'object',
    properties: {
      reason: {
        type: 'string',
        enum: [...SUPPORT_BOT_HANDOFF_REASONS],
        description: 'Lý do chuyển nhân viên',
      },
    },
    required: ['reason'],
  };
  readonly argsSchema = argsSchema;

  execute(context: ToolContext, args: z.infer<typeof argsSchema>): Promise<ToolOutput> {
    if (!context.support) {
      return Promise.reject(
        AppException.forbidden('Chỉ chuyển nhân viên được trong yêu cầu hỗ trợ'),
      );
    }
    context.support.requestHandoff(args.reason);
    return Promise.resolve({
      result: {
        status: 'Đã ghi nhận: yêu cầu sẽ được chuyển cho nhân viên ngay sau câu trả lời này',
      },
    });
  }
}
