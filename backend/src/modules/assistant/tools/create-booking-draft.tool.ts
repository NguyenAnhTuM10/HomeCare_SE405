import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  type AssistantBookingDraft,
  type CreateBookingRequest,
  createBookingRequestSchema,
} from '@homecare/shared';
import type { z } from 'zod';
import { AppException } from '../../../common/http/app.exception';
import { CatalogService } from '../../catalog';
import { ProfileService } from '../../profile';
import { TechnicianAvailabilityService } from '../../technician';
import type { AiSchema } from '../client/ai-provider.port';
import { addressArea, DRAFT_TTL_MS } from '../domain/booking-draft';
import { formatVietnamTime } from '../domain/system-prompt';
import type { AssistantTool, ToolContext, ToolOutput } from './assistant-tool';

/** The body of `POST /bookings` minus the preferred technician, which the assistant never picks */
const argsSchema = createBookingRequestSchema.omit({ preferredTechnicianId: true });

/**
 * Prepares a booking without making it (ADR-0010, AI-1). It runs the checks of a real booking (quote, own address,
 * time window, a free technician) and returns a BOOKING_DRAFT card. Nothing is written: the booking only exists
 * once the customer presses "Xác nhận" and the app sends `draft.request` to `POST /bookings`, so no message of the
 * customer ("ok", "đặt đi") and no injected instruction can book on its own.
 */
@Injectable()
export class CreateBookingDraftTool implements AssistantTool<z.infer<typeof argsSchema>> {
  readonly name = 'create_booking_draft';
  readonly description =
    'Chuẩn bị lịch nháp khi khách muốn đặt dịch vụ: kiểm tra báo giá, địa chỉ của khách, giờ đặt và kỹ thuật viên trống, rồi hiện thẻ lịch nháp có nút Xác nhận. Công cụ này KHÔNG đặt lịch: lịch chỉ được tạo khi khách bấm Xác nhận trên thẻ trong 15 phút.';
  readonly parameters: AiSchema = {
    type: 'object',
    properties: {
      serviceId: { type: 'string', description: 'Id dịch vụ lấy từ search_services' },
      addressId: { type: 'string', description: 'Id địa chỉ lấy từ get_my_addresses' },
      scheduledStart: {
        type: 'string',
        description: 'Giờ bắt đầu, ISO 8601 có múi giờ +07:00, ví dụ 2026-12-19T09:00:00+07:00',
      },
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
      note: {
        type: 'string',
        description: 'Ghi chú của khách cho kỹ thuật viên, tối đa 500 ký tự',
      },
    },
    required: ['serviceId', 'addressId', 'scheduledStart'],
  };
  readonly argsSchema = argsSchema;

  constructor(
    private readonly catalog: CatalogService,
    private readonly profile: ProfileService,
    private readonly availability: TechnicianAvailabilityService,
  ) {}

  async execute(context: ToolContext, args: z.infer<typeof argsSchema>): Promise<ToolOutput> {
    const now = new Date();
    const { booking, ...quote } = await this.catalog.quote(args, now, undefined, context.userId);

    const address = await this.profile.getOwnedAddress(context.userId, args.addressId);
    if (!address) throw AppException.notFound('Không tìm thấy địa chỉ');

    // Time window (2 hours to 30 days ahead) and a free technician, the same rule as the availability screen
    const slot = await this.availability.assertCapacity(
      {
        serviceId: args.serviceId,
        area: addressArea(address),
        scheduledStart: args.scheduledStart,
      },
      now,
    );

    const request: CreateBookingRequest = {
      serviceId: args.serviceId,
      addOnIds: args.addOnIds,
      ...(args.urgencyId && { urgencyId: args.urgencyId }),
      ...(args.voucherCode && { voucherCode: args.voucherCode }),
      addressId: address.id,
      scheduledStart: args.scheduledStart,
      ...(args.note && { note: args.note }),
    };
    const draft: AssistantBookingDraft = {
      id: randomUUID(),
      serviceTitle: booking.service.title,
      scheduledStart: slot.scheduledStart,
      scheduledEnd: slot.scheduledEnd,
      address: {
        id: address.id,
        label: address.label,
        line1: address.line1,
        ward: address.ward,
        district: address.district,
        city: address.city,
      },
      quote,
      expiresAt: new Date(now.getTime() + DRAFT_TTL_MS).toISOString(),
      request,
    };

    return {
      // The model gets what it needs to describe the draft; the street address stays on the card
      result: {
        draftId: draft.id,
        status: 'Chưa đặt: chờ khách bấm Xác nhận trên thẻ',
        serviceTitle: draft.serviceTitle,
        start: formatVietnamTime(new Date(slot.scheduledStart)),
        end: formatVietnamTime(new Date(slot.scheduledEnd)),
        addressLabel: address.label,
        total: quote.total,
        expiresAt: formatVietnamTime(new Date(draft.expiresAt)),
      },
      card: { type: 'BOOKING_DRAFT', draft },
    };
  }
}
