import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { CatalogService } from '../../catalog';
import type { AiSchema } from '../client/ai-provider.port';
import type { AssistantTool, ToolContext, ToolOutput } from './assistant-tool';

const argsSchema = z.object({}).strict();

/** Add-ons, vouchers and urgency levels the model needs to build a quote request. No card: it is only input for `get_quote`. */
@Injectable()
export class GetServiceOptionsTool implements AssistantTool<z.infer<typeof argsSchema>> {
  readonly name = 'get_service_options';
  readonly description =
    'Lấy các tùy chọn khi đặt dịch vụ: dịch vụ cộng thêm (add-on), voucher đang áp dụng được, mức khẩn cấp và phí kiểm tra của sửa chữa. Cần gọi trước khi báo giá có add-on hoặc mức khẩn cấp để biết id.';
  readonly parameters: AiSchema = { type: 'object', properties: {} };
  readonly argsSchema = argsSchema;

  constructor(private readonly catalog: CatalogService) {}

  async execute(context: ToolContext): Promise<ToolOutput> {
    const [booking, repair] = await Promise.all([
      // With the customer, so their own vouchers (refund vouchers, HC-106) are listed like on the booking screen
      this.catalog.getBookingOptions(undefined, context.userId),
      this.catalog.getRepairOptions(),
    ]);
    return {
      result: {
        platformFee: booking.platformFee,
        addOns: booking.addOns.map(({ id, label, price }) => ({ id, label, price })),
        vouchers: booking.vouchers,
        repair: {
          diagnosticFee: repair.diagnosticFee,
          warrantyDays: repair.warrantyDays,
          urgencyLevels: repair.urgencyLevels.map(({ id, label, fee, etaLabel }) => ({
            id,
            label,
            fee,
            etaLabel,
          })),
        },
      },
    };
  }
}
