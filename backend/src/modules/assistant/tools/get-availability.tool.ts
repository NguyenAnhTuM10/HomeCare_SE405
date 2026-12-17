import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppException } from '../../../common/http/app.exception';
import { ProfileService } from '../../profile';
import { TechnicianAvailabilityService } from '../../technician';
import type { AiSchema } from '../client/ai-provider.port';
import { addressArea } from '../domain/booking-draft';
import { formatVietnamTime } from '../domain/system-prompt';
import type { AssistantTool, ToolContext, ToolOutput } from './assistant-tool';

const argsSchema = z
  .object({
    serviceId: z.uuid(),
    addressId: z.uuid(),
    scheduledStart: z.iso.datetime({ offset: true }),
  })
  .strict();

/**
 * Whether a technician is free for this service at this time and address, the same check as
 * `GET /technician-availability`. The area is taken from the customer's own address on the server.
 */
@Injectable()
export class GetAvailabilityTool implements AssistantTool<z.infer<typeof argsSchema>> {
  readonly name = 'get_availability';
  readonly description =
    'Kiểm tra còn kỹ thuật viên trống cho một dịch vụ vào một giờ, tại một địa chỉ đã lưu của khách. Giờ đặt phải cách hiện tại ít nhất 2 giờ và trong vòng 30 ngày.';
  readonly parameters: AiSchema = {
    type: 'object',
    properties: {
      serviceId: { type: 'string', description: 'Id dịch vụ lấy từ search_services' },
      addressId: { type: 'string', description: 'Id địa chỉ lấy từ get_my_addresses' },
      scheduledStart: {
        type: 'string',
        description: 'Giờ bắt đầu, ISO 8601 có múi giờ +07:00, ví dụ 2026-12-19T09:00:00+07:00',
      },
    },
    required: ['serviceId', 'addressId', 'scheduledStart'],
  };
  readonly argsSchema = argsSchema;

  constructor(
    private readonly profile: ProfileService,
    private readonly availability: TechnicianAvailabilityService,
  ) {}

  async execute(context: ToolContext, args: z.infer<typeof argsSchema>): Promise<ToolOutput> {
    const address = await this.profile.getOwnedAddress(context.userId, args.addressId);
    if (!address) throw AppException.notFound('Không tìm thấy địa chỉ');

    const slot = await this.availability.getAvailability({
      serviceId: args.serviceId,
      area: addressArea(address),
      scheduledStart: args.scheduledStart,
    });
    return {
      result: {
        start: formatVietnamTime(new Date(slot.scheduledStart)),
        end: formatVietnamTime(new Date(slot.scheduledEnd)),
        available: slot.available,
        freeTechnicians: slot.capacity,
      },
    };
  }
}
