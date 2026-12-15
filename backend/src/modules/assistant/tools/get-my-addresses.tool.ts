import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ProfileService } from '../../profile';
import type { AiSchema } from '../client/ai-provider.port';
import type { AssistantTool, ToolContext, ToolOutput } from './assistant-tool';

const argsSchema = z.object({}).strict();

/**
 * The customer's saved addresses, so the model can pick an `addressId` ("ở nhà" is the one labelled "Nhà").
 * The model gets the label and the district only: street, ward and coordinates stay on the server.
 */
@Injectable()
export class GetMyAddressesTool implements AssistantTool<z.infer<typeof argsSchema>> {
  readonly name = 'get_my_addresses';
  readonly description =
    'Liệt kê các địa chỉ đã lưu của khách đang chat: id, nhãn (ví dụ "Nhà", "Công ty"), quận, thành phố và địa chỉ nào là mặc định. Gọi để lấy addressId trước khi xem lịch trống hoặc tạo lịch nháp.';
  readonly parameters: AiSchema = { type: 'object', properties: {} };
  readonly argsSchema = argsSchema;

  constructor(private readonly profile: ProfileService) {}

  async execute(context: ToolContext): Promise<ToolOutput> {
    const addresses = await this.profile.listAddresses(context.userId);
    return {
      result: {
        addresses: addresses.map(({ id, label, district, city, isDefault }) => ({
          id,
          label,
          district,
          city,
          isDefault,
        })),
      },
    };
  }
}
