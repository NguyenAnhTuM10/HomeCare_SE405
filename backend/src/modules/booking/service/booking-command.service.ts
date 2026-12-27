/**
 * Layer service (HC-33): BookingController gọi để xác nhận đặt lịch.
 * Điều phối CatalogService, Policy khung giờ, port địa chỉ, Repository, audit và outbox trong một giao dịch.
 * HC-121: chốt phiên bản checklist mới nhất của dịch vụ ngay trong giao dịch tạo lịch.
 * HC-118: dùng chung bộ cấp mã lịch với BookingWarrantyService.
 */
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  bookingCreatedSchema,
  type BookingDetail,
  type CreateBookingRequest,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { AppConfig } from '../../../common/config/app-config';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { CatalogService } from '../../catalog';
import { CustomerDebtService } from '../../customer-debts';
import { OWNED_ADDRESS_PORT, type OwnedAddressPort } from '../client/owned-address.port';
import { OWNED_DEVICE_PORT, type OwnedDevicePort } from '../client/owned-device.port';
import { getBookingSchedule } from '../domain/booking-schedule.policy';
import { generateBookingCode } from '../domain/booking-code';
import { toBookingDetail } from '../mapper/booking.mapper';
import { familiarTechnician } from '../repository/dispatch-query';
import { BookingRepository } from '../repository/booking.repository';

const BOOKING_CREATED = 'booking.created';
const INITIAL_STATUS = 'PENDING_DISPATCH';

/** Spring: @Service. Đường đi: BookingController → đây → CatalogService và BookingRepository để chốt giá khi đặt. */
@Injectable()
export class BookingCommandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingRepository,
    private readonly catalog: CatalogService,
    @Inject(OWNED_ADDRESS_PORT) private readonly addresses: OwnedAddressPort,
    @Inject(OWNED_DEVICE_PORT) private readonly devices: OwnedDevicePort,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly customerDebts: CustomerDebtService,
    private readonly config: AppConfig,
  ) {}

  create(customerId: string, input: CreateBookingRequest): Promise<BookingDetail> {
    // [QUAN TRỌNG] BKG-2 và CLAUDE.md quy tắc 5: giá chốt, giữ lượt, booking, lịch sử, audit và outbox
    // cùng một transaction. Lỗi ở bất kỳ bước ghi nào đều hoàn tác lượt voucher lẫn booking.
    return this.prisma.$transaction((tx) => this.createInTx(customerId, input, tx));
  }

  // Spec resale §9: luồng đồ cũ dùng lại cùng kiểm tra và ghi lịch trong giao dịch của caller.
  async createInTx(
    customerId: string,
    input: CreateBookingRequest,
    tx: DbClient,
    options?: { allowInspection?: boolean },
  ): Promise<BookingDetail> {
    const now = new Date();
    // Mục 3: dùng đúng báo giá HC-29, phía server quyết định mọi số tiền.
    // Spec resale §6.1: chỉ đường gọi nội bộ chuyển quyền báo giá kiểm định.
    const quote = options?.allowInspection
      ? await this.catalog.quote(input, now, tx, customerId, options)
      : await this.catalog.quote(input, now, tx, customerId);
    const { service, durationMin, addOns } = quote.booking;

    // Mục 5.1: xác nhận giờ bắt đầu và suy ra giờ kết thúc từ thời lượng dịch vụ đã đọc trong báo giá.
    const demo = this.config.get('DEMO_TOOLS');
    const schedule = getBookingSchedule(input.scheduledStart, durationMin, now, demo);
    if (!schedule) {
      throw new AppException(
        'BOOKING_TIME_INVALID',
        'Giờ đặt lịch phải cách hiện tại ít nhất 2 giờ và tối đa 30 ngày',
        HttpStatus.BAD_REQUEST,
      );
    }

    // CLAUDE.md quy tắc 1 và 3: port tra theo chủ sở hữu ở module profile. Null trả 404 để tránh dò địa chỉ.
    // Đọc bằng `tx`: giao dịch đang giữ một kết nối, xin thêm kết nối nữa thì khoảng 10 người đặt cùng lúc là treo.
    const address = await this.addresses.getOwnedAddress(customerId, input.addressId, tx);
    if (!address) throw AppException.notFound('Không tìm thấy địa chỉ');

    // HC-50: thiết bị gắn lịch phải thuộc chính khách; id của người khác trả 404 (IDOR).
    if (input.deviceId && !(await this.devices.isOwnedDevice(customerId, input.deviceId, tx))) {
      throw AppException.notFound('Không tìm thấy thiết bị');
    }

    // Luật chặn đặt lịch (PAY-3): còn bất kỳ khoản nợ OPEN nào, kể cả phí hủy muộn, thì từ chối.
    // Hàm này khóa theo khách đến hết transaction để không lọt lịch mới khi nợ đang được ghi. Đặt sau
    // các bước chỉ đọc (báo giá, địa chỉ) để hai lần đặt đồng thời vẫn tranh được lượt voucher.
    // Lịch mới chưa có dòng booking/payment để khóa nên không phá thứ tự booking → payment → khách.
    if (await this.customerDebts.hasOpenDebt(customerId, tx)) {
      throw AppException.conflict(
        'CUSTOMER_DEBT_OVERDUE',
        'Bạn cần thanh toán khoản nợ trước khi đặt lịch mới',
      );
    }

    // BKG-2: chốt lượt sau khi kiểm giờ và địa chỉ, trước khi ghi booking. Báo giá chỉ kiểm điều kiện đọc.
    if (quote.voucherCode !== null) {
      await this.catalog.reserveVoucher(quote.voucherCode, now, tx, customerId);
    }

    // HC-121: chốt ID phiên bản mới nhất trong giao dịch tạo lịch để bản mới chỉ áp dụng cho lần đặt sau.
    const checklistTemplateId = await this.catalog.getLatestChecklistTemplateId(service.id, tx);

    // Mục 4 và ADR-0009: tạo lịch chờ điều phối, chưa thanh toán. Chốt snapshot để sửa hồ sơ hoặc giá
    // catalog về sau không thay đổi địa chỉ và số tiền của lần đặt này.
    const booking = await this.bookings.create(
      {
        code: generateBookingCode(now),
        customerId,
        serviceId: service.id,
        checklistTemplateId,
        ...schedule,
        addressSnapshot: address,
        lat: address.lat,
        lng: address.lng,
        status: INITIAL_STATUS,
        paymentStatus: 'UNPAID',
        preferredTechnicianId: await familiarTechnician(
          tx,
          customerId,
          input.preferredTechnicianId,
        ),
        subtotal: quote.serviceAmount,
        // G đã gồm add-on. Cột riêng chỉ ghi tổng các dòng snapshot để đối chiếu, không cộng lại vào T.
        addOnTotal: addOns.reduce((sum, line) => sum + line.price, 0),
        platformFee: quote.platformFee,
        discount: quote.discount,
        total: quote.total,
        voucherCode: quote.voucherCode,
        deviceId: input.deviceId ?? null,
        note: input.note,
        addOns: { create: addOns },
      },
      tx,
    );

    // Mục 4: ghi mốc đầu của timeline cùng danh tính khách đã xác thực (CLAUDE.md quy tắc 3, 5).
    const payload = bookingCreatedSchema.parse({
      bookingId: booking.id,
      customerId,
      serviceId: booking.serviceId,
      scheduledStart: booking.scheduledStart.toISOString(),
      scheduledEnd: booking.scheduledEnd.toISOString(),
      preferredTechnicianId: booking.preferredTechnicianId,
    });
    await this.bookings.addStatusHistory(
      {
        bookingId: booking.id,
        from: null,
        to: INITIAL_STATUS,
        actorId: customerId,
        actorRole: 'CUSTOMER',
        metadata: quote.booking.emergency ? { ...payload, emergency: true } : payload,
      },
      tx,
    );

    // CLAUDE.md quy tắc 5: audit xác định ai đặt, outbox cho worker điều phối chỉ sau commit.
    await this.audit.record(
      {
        action: BOOKING_CREATED,
        entityType: 'booking',
        entityId: booking.id,
        actorId: customerId,
        actorRole: 'CUSTOMER',
        metadata: payload,
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: BOOKING_CREATED,
      aggregateType: 'booking',
      aggregateId: booking.id,
      payload,
    });

    return toBookingDetail(booking, service);
  }
}
