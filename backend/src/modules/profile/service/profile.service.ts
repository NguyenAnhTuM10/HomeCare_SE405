import { forwardRef, Inject, Injectable } from '@nestjs/common';
import type {
  AddressInput,
  AddressView,
  DeviceInput,
  DeviceMaintenanceView,
  DeviceQrLookupView,
  DeviceUpdateInput,
  DeviceView,
  PaymentMethodView,
  ProfileOptionsResponse,
  ProfileUpdateInput,
  ProfileView,
  ReminderCreateInput,
  ReminderUpdateInput,
  ReminderView,
  ServiceDomain,
  TechnicianDeviceCreateInput,
  TechnicianDeviceUpdateInput,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Address, Device } from '../../../generated/prisma/client';
import { BookingQueryService, BookingTransitionService } from '../../booking';
import { IdentityAccountService, type AuthenticatedUser } from '../../identity';
import { buildPaymentMethods } from '../domain/payment-method.catalog';
import { NOTIFICATION_OPTIONS } from '../domain/profile-options';
import { computeDeviceHealth } from '../domain/device-health';
import { generateQrToken } from '../domain/device-qr';
import { resolveDeviceType } from '../domain/device-type';
import {
  assertReminderTransition,
  daysUntilDue,
  isReminderOverdue,
} from '../domain/reminder.policy';
import {
  toDateOnly,
  toDeviceMaintenanceView,
  toDeviceView,
  toReminderView,
} from '../mapper/device.mapper';
import { normalizeAddressInput, toAddressView, toProfileView } from '../mapper/profile.mapper';
import { ProfileRepository, type ReminderRow } from '../repository/profile.repository';

/** Snapshot đủ trường cho booking khi tạo lịch (HC-33), luôn lọc theo chủ sở hữu. */
export interface OwnedAddressSnapshot {
  id: string;
  label: string;
  line1: string;
  ward: string | null;
  district: string;
  city: string;
  lat: number;
  lng: number;
}

/**
 * HC-21: hồ sơ, địa chỉ có toạ độ và phương thức thanh toán của chính người gọi.
 * Controller chỉ gọi service; service giữ quy tắc sở hữu, transaction, audit và outbox.
 */
@Injectable()
export class ProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: ProfileRepository,
    private readonly identity: IdentityAccountService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    @Inject(forwardRef(() => BookingQueryService))
    private readonly bookings: BookingQueryService,
    @Inject(forwardRef(() => BookingTransitionService))
    private readonly bookingTransitions: BookingTransitionService,
  ) {}

  async getProfile(userId: string): Promise<ProfileView> {
    const [account, defaultAddress] = await Promise.all([
      this.identity.getAccount(userId),
      this.repository.findDefaultAddress(userId),
    ]);
    return toProfileView(account, defaultAddress);
  }

  async updateProfile(user: AuthenticatedUser, input: ProfileUpdateInput): Promise<ProfileView> {
    const account = await this.identity.getAccount(user.id);
    // Email/SĐT là định danh đăng nhập: đổi email phải qua xác minh của identity, không sửa từ màn hồ sơ.
    if (input.email !== undefined && input.email !== account.email) {
      throw AppException.conflict(
        'PROFILE_EMAIL_IMMUTABLE',
        'Email đăng nhập không đổi được ở màn hồ sơ',
      );
    }
    const phone = input.phone === undefined ? account.phone : input.phone || null;
    const updated = await this.identity.updateAccount(
      user.id,
      { fullName: input.name, phone },
      user.role,
    );
    const defaultAddress = await this.repository.findDefaultAddress(user.id);
    return toProfileView(updated, defaultAddress);
  }

  getOptions(): ProfileOptionsResponse {
    return { notificationOptions: [...NOTIFICATION_OPTIONS] };
  }

  async listPaymentMethods(userId: string): Promise<PaymentMethodView[]> {
    const account = await this.identity.getAccount(userId);
    return buildPaymentMethods(account.fullName);
  }

  async listAddresses(userId: string): Promise<AddressView[]> {
    const [addresses, profile] = await Promise.all([
      this.repository.findAddresses(userId),
      this.repository.findCustomerProfile(userId),
    ]);
    const defaultAddressId = profile?.defaultAddressId ?? null;
    return addresses.map((address) => toAddressView(address, defaultAddressId));
  }

  async createAddress(user: AuthenticatedUser, input: AddressInput): Promise<AddressView> {
    const data = normalizeAddressInput(input);
    return this.prisma.$transaction(async (tx) => {
      const profile = await this.repository.findCustomerProfile(user.id, tx);
      const address = await this.repository.createAddress(user.id, data, tx);
      // Địa chỉ đầu tiên tự thành mặc định để màn đặt lịch luôn có địa chỉ gợi ý.
      const defaultAddressId = profile?.defaultAddressId ?? address.id;
      if (defaultAddressId === address.id) {
        await this.repository.setDefaultAddress(user.id, address.id, tx);
      }

      await this.audit.record(
        {
          action: 'profile.address_created',
          entityType: 'address',
          entityId: address.id,
          actorId: user.id,
          actorRole: user.role,
          metadata: { label: address.label, line1: address.line1, district: address.district },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'profile.address_created',
        aggregateType: 'address',
        aggregateId: address.id,
        payload: { userId: user.id, addressId: address.id },
      });
      return toAddressView(address, defaultAddressId);
    });
  }

  async updateAddress(
    user: AuthenticatedUser,
    addressId: string,
    input: AddressInput,
  ): Promise<AddressView> {
    const data = normalizeAddressInput(input);
    return this.prisma.$transaction(async (tx) => {
      await this.requireOwnedAddress(user.id, addressId, tx);
      const address = await this.repository.updateAddress(user.id, addressId, data, tx);
      const profile = await this.repository.findCustomerProfile(user.id, tx);

      await this.audit.record(
        {
          action: 'profile.address_updated',
          entityType: 'address',
          entityId: address.id,
          actorId: user.id,
          actorRole: user.role,
          metadata: { label: address.label, line1: address.line1, district: address.district },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'profile.address_updated',
        aggregateType: 'address',
        aggregateId: address.id,
        payload: { userId: user.id, addressId: address.id },
      });
      return toAddressView(address, profile?.defaultAddressId ?? null);
    });
  }

  /** Xoá địa chỉ; nếu là địa chỉ mặc định thì chọn địa chỉ còn lại lâu nhất làm mặc định mới. */
  async deleteAddress(user: AuthenticatedUser, addressId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const address = await this.requireOwnedAddress(user.id, addressId, tx);
      const profile = await this.repository.findCustomerProfile(user.id, tx);
      await this.repository.deleteAddress(user.id, addressId, tx);

      let nextDefaultId = profile?.defaultAddressId ?? null;
      if (nextDefaultId === addressId) {
        const fallback = await this.repository.findFallbackAddress(user.id, tx);
        nextDefaultId = fallback?.id ?? null;
        await this.repository.setDefaultAddress(user.id, nextDefaultId, tx);
      }

      await this.audit.record(
        {
          action: 'profile.address_deleted',
          entityType: 'address',
          entityId: addressId,
          actorId: user.id,
          actorRole: user.role,
          metadata: { label: address.label, nextDefaultAddressId: nextDefaultId },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'profile.address_deleted',
        aggregateType: 'address',
        aggregateId: addressId,
        payload: { userId: user.id, addressId, nextDefaultAddressId: nextDefaultId },
      });
    });
  }

  async setDefaultAddress(user: AuthenticatedUser, addressId: string): Promise<AddressView> {
    return this.prisma.$transaction(async (tx) => {
      const address = await this.requireOwnedAddress(user.id, addressId, tx);
      await this.repository.setDefaultAddress(user.id, addressId, tx);

      await this.audit.record(
        {
          action: 'profile.default_address_changed',
          entityType: 'address',
          entityId: addressId,
          actorId: user.id,
          actorRole: user.role,
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'profile.default_address_changed',
        aggregateType: 'address',
        aggregateId: addressId,
        payload: { userId: user.id, addressId },
      });
      return toAddressView(address, addressId);
    });
  }

  /**
   * Hàm đọc cho module khác (booking) qua port: trả `null` như "không tìm thấy" để không dò id.
   * Đang trong giao dịch thì phải truyền `tx`, để không chiếm thêm một kết nối.
   */
  async getOwnedAddress(
    userId: string,
    addressId: string,
    tx?: DbClient,
  ): Promise<OwnedAddressSnapshot | null> {
    const address = await this.repository.findOwnedAddress(userId, addressId, tx);
    return address ? toOwnedAddressSnapshot(address) : null;
  }

  // -----------------------------------------------------------------------------------------------------------
  // HC-23: thiết bị & nhắc bảo trì.
  // -----------------------------------------------------------------------------------------------------------

  async listDevices(userId: string): Promise<DeviceView[]> {
    const [devices, types] = await Promise.all([
      this.repository.findDevices(userId),
      this.repository.findDeviceTypes(),
    ]);
    const now = new Date();
    return devices.map((device) =>
      toDeviceView(device, resolveDeviceType(types, device.type).cycleDays, now),
    );
  }

  /** HC-50: booking chỉ cần biết thiết bị có thuộc khách hay không. */
  async isOwnedDevice(userId: string, deviceId: string, tx?: DbClient): Promise<boolean> {
    return (await this.repository.findOwnedDevice(userId, deviceId, tx)) !== null;
  }

  /**
   * HC-50: đổi token tem QR ra thiết bị kèm lịch sử chăm sóc theo thiết bị.
   * Chủ máy xem được; thợ chỉ xem khi đang có job với khách đó; người khác nhận 404 (IDOR).
   */
  async lookupDeviceByQr(actor: AuthenticatedUser, qrToken: string): Promise<DeviceQrLookupView> {
    const device = await this.repository.findDeviceByQrToken(qrToken);
    if (!device) throw AppException.notFound('Không tìm thấy thiết bị');
    await this.assertDeviceAccess(actor, device);
    return this.buildQrLookupView(device);
  }

  /** HC-50: lịch sử chăm sóc lấy theo đúng thiết bị. */
  async getDeviceMaintenance(
    actor: AuthenticatedUser,
    deviceId: string,
  ): Promise<DeviceMaintenanceView[]> {
    const device = await this.repository.findDeviceById(deviceId);
    if (!device) throw AppException.notFound('Không tìm thấy thiết bị');
    await this.assertDeviceAccess(actor, device);
    const rows = await this.repository.findDeviceMaintenances(device.id);
    return rows.map(toDeviceMaintenanceView);
  }

  /** HC-50 (ACC-4): KTV đăng ký thiết bị lần đầu khi lịch với khách đang ARRIVED/IN_PROGRESS. */
  async registerDeviceForTechnician(
    user: AuthenticatedUser,
    input: TechnicianDeviceCreateInput,
  ): Promise<DeviceView> {
    const types = await this.repository.findDeviceTypes();
    const resolved = resolveDeviceType(types, input.type);
    const now = new Date();
    const health = computeDeviceHealth({
      lastServicedAt: null,
      createdAt: now,
      cycleDays: resolved.cycleDays,
      now,
    });

    return this.prisma.$transaction(async (tx) => {
      const booking = await this.bookings.getWorkflowContext(input.bookingId, tx);
      if (booking.technicianId !== user.id) {
        throw AppException.notFound('Không tìm thấy lịch đặt');
      }
      this.assertTechnicianCanEditDevice(booking.status);

      const device = await this.repository.createDevice(
        booking.customerId,
        {
          name: input.name,
          type: resolved.type,
          brand: input.brand,
          room: input.room,
          model: input.model ?? null,
          serial: input.serial ?? null,
          qrToken: generateQrToken(),
          healthScore: health.score,
          warrantyUntil: input.warrantyUntil ? parseDateOnly(input.warrantyUntil) : null,
        },
        tx,
      );
      await this.bookingTransitions.linkDeviceForTechnician(
        booking.bookingId,
        user.id,
        device.id,
        tx,
      );
      await this.audit.record(
        {
          action: 'profile.device_created',
          entityType: 'device',
          entityId: device.id,
          actorId: user.id,
          actorRole: user.role,
          metadata: {
            name: device.name,
            type: device.type,
            bookingId: booking.bookingId,
            createdForCustomerId: booking.customerId,
          },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'profile.device_created',
        aggregateType: 'device',
        aggregateId: device.id,
        payload: {
          userId: booking.customerId,
          deviceId: device.id,
          type: device.type,
          actorId: user.id,
          bookingId: booking.bookingId,
        },
      });
      return toDeviceView(device, resolved.cycleDays, now);
    });
  }

  /** HC-50 (ACC-4): KTV sửa thiết bị của khách khi lịch đang ARRIVED/IN_PROGRESS. */
  async updateDeviceForTechnician(
    user: AuthenticatedUser,
    deviceId: string,
    input: TechnicianDeviceUpdateInput,
  ): Promise<DeviceView> {
    const types = await this.repository.findDeviceTypes();
    return this.prisma.$transaction(async (tx) => {
      const booking = await this.bookings.getWorkflowContext(input.bookingId, tx);
      if (booking.technicianId !== user.id) {
        throw AppException.notFound('Không tìm thấy lịch đặt');
      }
      this.assertTechnicianCanEditDevice(booking.status);

      const existing = await this.repository.findDeviceById(deviceId, tx);
      // IDOR: thiết bị của khách khác không được sửa, trả 404 như không tồn tại.
      if (!existing || existing.userId !== booking.customerId) {
        throw AppException.notFound('Không tìm thấy thiết bị');
      }
      const resolved = resolveDeviceType(types, input.type ?? existing.type);
      const now = new Date();
      const health = computeDeviceHealth({
        lastServicedAt: existing.lastServicedAt,
        createdAt: existing.createdAt,
        cycleDays: resolved.cycleDays,
        now,
      });
      const device = await this.repository.updateDevice(
        existing.userId,
        deviceId,
        {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.type !== undefined ? { type: resolved.type } : {}),
          ...(input.brand !== undefined ? { brand: input.brand } : {}),
          ...(input.room !== undefined ? { room: input.room } : {}),
          ...(input.model !== undefined ? { model: input.model } : {}),
          ...(input.serial !== undefined ? { serial: input.serial } : {}),
          ...(input.warrantyUntil !== undefined
            ? { warrantyUntil: parseDateOnly(input.warrantyUntil) }
            : {}),
          healthScore: health.score,
        },
        tx,
      );
      await this.audit.record(
        {
          action: 'profile.device_updated',
          entityType: 'device',
          entityId: device.id,
          actorId: user.id,
          actorRole: user.role,
          metadata: {
            name: device.name,
            type: device.type,
            bookingId: booking.bookingId,
            customerId: existing.userId,
          },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'profile.device_updated',
        aggregateType: 'device',
        aggregateId: device.id,
        payload: {
          userId: existing.userId,
          deviceId: device.id,
          actorId: user.id,
          bookingId: booking.bookingId,
        },
      });
      return toDeviceView(device, resolved.cycleDays, now);
    });
  }

  private assertTechnicianCanEditDevice(status: string): void {
    if (status !== 'ARRIVED' && status !== 'IN_PROGRESS') {
      throw AppException.conflict(
        'DEVICE_BOOKING_STATE_INVALID',
        'Chỉ đăng ký hoặc sửa thiết bị khi lịch đang ở trạng thái đã đến hoặc đang thực hiện',
      );
    }
  }

  private async assertDeviceAccess(actor: AuthenticatedUser, device: Device): Promise<void> {
    if (actor.role === 'CUSTOMER') {
      if (device.userId !== actor.id) throw AppException.notFound('Không tìm thấy thiết bị');
      return;
    }
    if (actor.role === 'TECHNICIAN') {
      if (!(await this.bookings.hasActiveJobWithCustomer(actor.id, device.userId))) {
        throw AppException.notFound('Không tìm thấy thiết bị');
      }
      return;
    }
    throw AppException.forbidden();
  }

  private async buildQrLookupView(device: Device): Promise<DeviceQrLookupView> {
    const [types, maintenance] = await Promise.all([
      this.repository.findDeviceTypes(),
      this.repository.findDeviceMaintenances(device.id),
    ]);
    const now = new Date();
    return {
      device: toDeviceView(device, resolveDeviceType(types, device.type).cycleDays, now),
      maintenance: maintenance.map(toDeviceMaintenanceView),
    };
  }

  async createDevice(user: AuthenticatedUser, input: DeviceInput): Promise<DeviceView> {
    const types = await this.repository.findDeviceTypes();
    const resolved = resolveDeviceType(types, input.type);
    const now = new Date();
    const health = computeDeviceHealth({
      lastServicedAt: null,
      createdAt: now,
      cycleDays: resolved.cycleDays,
      now,
    });

    return this.prisma.$transaction(async (tx) => {
      const device = await this.repository.createDevice(
        user.id,
        {
          name: input.name,
          type: resolved.type,
          brand: input.brand,
          room: input.room,
          model: input.model ?? null,
          serial: input.serial ?? null,
          qrToken: generateQrToken(),
          healthScore: health.score,
          warrantyUntil: input.warrantyUntil ? parseDateOnly(input.warrantyUntil) : null,
        },
        tx,
      );

      await this.audit.record(
        {
          action: 'profile.device_created',
          entityType: 'device',
          entityId: device.id,
          actorId: user.id,
          actorRole: user.role,
          metadata: { name: device.name, type: device.type },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'profile.device_created',
        aggregateType: 'device',
        aggregateId: device.id,
        payload: { userId: user.id, deviceId: device.id, type: device.type },
      });
      return toDeviceView(device, resolved.cycleDays, now);
    });
  }

  async updateDevice(
    user: AuthenticatedUser,
    deviceId: string,
    input: DeviceUpdateInput,
  ): Promise<DeviceView> {
    const types = await this.repository.findDeviceTypes();
    return this.prisma.$transaction(async (tx) => {
      const existing = await this.requireOwnedDevice(user.id, deviceId, tx);
      const resolved = resolveDeviceType(types, input.type ?? existing.type);
      const now = new Date();
      const health = computeDeviceHealth({
        lastServicedAt: existing.lastServicedAt,
        createdAt: existing.createdAt,
        cycleDays: resolved.cycleDays,
        now,
      });
      const device = await this.repository.updateDevice(
        user.id,
        deviceId,
        {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.type !== undefined ? { type: resolved.type } : {}),
          ...(input.brand !== undefined ? { brand: input.brand } : {}),
          ...(input.room !== undefined ? { room: input.room } : {}),
          ...(input.model !== undefined ? { model: input.model } : {}),
          ...(input.serial !== undefined ? { serial: input.serial } : {}),
          ...(input.warrantyUntil !== undefined
            ? { warrantyUntil: parseDateOnly(input.warrantyUntil) }
            : {}),
          healthScore: health.score,
        },
        tx,
      );

      await this.audit.record(
        {
          action: 'profile.device_updated',
          entityType: 'device',
          entityId: device.id,
          actorId: user.id,
          actorRole: user.role,
          metadata: { name: device.name, type: device.type },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'profile.device_updated',
        aggregateType: 'device',
        aggregateId: device.id,
        payload: { userId: user.id, deviceId: device.id },
      });
      return toDeviceView(device, resolved.cycleDays, now);
    });
  }

  async listReminders(userId: string): Promise<ReminderView[]> {
    const reminders = await this.repository.findReminders(userId);
    const now = new Date();
    return reminders.map((reminder) => toReminderView(reminder, now));
  }

  async createReminder(user: AuthenticatedUser, input: ReminderCreateInput): Promise<ReminderView> {
    return this.prisma.$transaction(async (tx) => {
      // IDOR: thiết bị của người khác trả 404, không xác nhận id tồn tại.
      if (input.deviceId) await this.requireOwnedDevice(user.id, input.deviceId, tx);
      const reminder = await this.repository.createReminder(
        {
          userId: user.id,
          deviceId: input.deviceId ?? null,
          title: input.title,
          type: input.type,
          domain: input.domain,
          dueDate: parseDateOnly(input.dueDate),
          note: input.note ?? null,
          status: 'PENDING',
        },
        tx,
      );

      await this.audit.record(
        {
          action: 'profile.reminder_created',
          entityType: 'reminder',
          entityId: reminder.id,
          actorId: user.id,
          actorRole: user.role,
          metadata: { title: reminder.title, dueDate: toDateOnly(reminder.dueDate) },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'profile.reminder_created',
        aggregateType: 'reminder',
        aggregateId: reminder.id,
        payload: {
          userId: user.id,
          reminderId: reminder.id,
          deviceId: reminder.deviceId,
          dueDate: toDateOnly(reminder.dueDate),
        },
      });
      return toReminderView(reminder);
    });
  }

  async updateReminder(
    user: AuthenticatedUser,
    reminderId: string,
    input: ReminderUpdateInput,
  ): Promise<ReminderView> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await this.requireOwnedReminder(user.id, reminderId, tx);
      const to = input.status === 'done' ? 'DONE' : 'SCHEDULED';
      assertReminderTransition(existing.status, to, input.bookingId);
      const now = new Date();
      const bookingId = input.bookingId ?? existing.bookingId;
      // IDOR: không cho gắn nhắc việc của mình vào booking của khách khác. Chỉ kiểm khi client
      // gửi bookingId mới; bookingId cũ đã được kiểm ở lần đặt lịch trước đó.
      if (input.bookingId) {
        const owned = await this.bookings.isOwnedByCustomer(input.bookingId, user.id, tx);
        if (!owned) throw AppException.notFound('Không tìm thấy lịch đặt');
      }
      const reminder = await this.repository.updateReminderStatus(
        user.id,
        reminderId,
        {
          status: to,
          ...(bookingId ? { bookingId } : {}),
          ...(to === 'DONE' ? { completedAt: now } : {}),
        },
        existing.status,
        tx,
      );
      if (!reminder) {
        throw new AppException(
          'PROFILE_REMINDER_STATUS_INVALID',
          'Nhắc việc vừa được cập nhật, vui lòng tải lại',
          409,
        );
      }

      await this.repository.addReminderHistory(
        {
          reminderId,
          userId: user.id,
          from: existing.status,
          to,
          bookingId: bookingId ?? null,
          note: to === 'DONE' ? 'Hoàn tất bảo trì' : 'Đã đặt lịch từ nhắc việc',
        },
        tx,
      );

      // Đánh dấu hoàn tất = đã bảo trì: ghi lịch sử bảo trì và tính lại sức khỏe trong CÙNG transaction.
      if (to === 'DONE' && reminder.deviceId) {
        await this.recordDeviceMaintenance(
          {
            userId: user.id,
            deviceId: reminder.deviceId,
            performedAt: now,
            bookingId: bookingId ?? null,
            reminderId: reminder.id,
            note: reminder.title,
          },
          tx,
        );
      }

      await this.audit.record(
        {
          action: 'profile.reminder_status_changed',
          entityType: 'reminder',
          entityId: reminder.id,
          actorId: user.id,
          actorRole: user.role,
          metadata: { from: existing.status, to, bookingId: bookingId ?? null },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'profile.reminder_status_changed',
        aggregateType: 'reminder',
        aggregateId: reminder.id,
        payload: {
          userId: user.id,
          reminderId: reminder.id,
          deviceId: reminder.deviceId,
          from: existing.status,
          to,
          bookingId: bookingId ?? null,
        },
      });
      return toReminderView(reminder, now);
    });
  }

  /**
   * Đợt 1, B4b: lịch gắn thiết bị đã hoàn tất thì ghi một lần bảo trì. Do BookingMaintenanceListener gọi.
   * Sự kiện được giao ít nhất một lần nên chạy lại không ghi đôi. Lịch kiểm định không phải bảo trì.
   */
  async recordBookingMaintenance(bookingId: string, customerId: string): Promise<void> {
    const booking = await this.bookings.getOwnedDetail(bookingId, customerId);
    const { deviceId, service, status } = booking;
    if (status !== 'COMPLETED' || !deviceId || service.domain === 'INSPECTION') return;
    const { completedAt } = await this.bookings.getDisputeContext(bookingId);
    const performedAt = completedAt ?? new Date();
    await this.prisma.$transaction(async (tx) => {
      const recorded = await this.recordDeviceMaintenance(
        {
          userId: customerId,
          deviceId,
          performedAt,
          bookingId,
          serviceId: service.id,
          reminderId: null,
          note: service.title,
        },
        tx,
      );
      if (recorded)
        await this.repository.closeAutoReminders(customerId, deviceId, bookingId, performedAt, tx);
    });
  }

  /**
   * Phần chung của nhắc việc DONE và lịch hoàn tất: ghi lịch sử, tính lại sức khỏe, outbox.
   * `false` khi thiết bị không còn hoặc lần bảo trì này đã được ghi trước đó.
   */
  private async recordDeviceMaintenance(
    record: {
      userId: string;
      deviceId: string;
      performedAt: Date;
      bookingId: string | null;
      serviceId?: string;
      reminderId: string | null;
      note: string;
    },
    tx: DbClient,
  ): Promise<boolean> {
    // Thiết bị đã bị xóa (hoặc không thuộc khách) thì bỏ qua.
    const device = await this.repository.findOwnedDevice(record.userId, record.deviceId, tx);
    if (!device) return false;
    if (!(await this.repository.createDeviceMaintenance(record, tx))) return false;

    const types = await this.repository.findDeviceTypes(tx);
    const cycleDays = resolveDeviceType(types, device.type).cycleDays;
    // Sự kiện đến muộn không được kéo mốc bảo trì gần nhất lùi lại.
    const lastServicedAt =
      device.lastServicedAt && device.lastServicedAt > record.performedAt
        ? device.lastServicedAt
        : record.performedAt;
    const health = computeDeviceHealth({
      lastServicedAt,
      createdAt: device.createdAt,
      cycleDays,
      now: new Date(),
    });
    await this.repository.setDeviceHealth(
      record.userId,
      device.id,
      { healthScore: health.score, lastServicedAt },
      tx,
    );
    await this.audit.record(
      {
        action: 'profile.device_maintenance_recorded',
        entityType: 'device',
        entityId: device.id,
        actorId: record.userId,
        metadata: { bookingId: record.bookingId, reminderId: record.reminderId },
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'profile.device_maintenance_recorded',
      aggregateType: 'device',
      aggregateId: device.id,
      payload: {
        userId: record.userId,
        deviceId: device.id,
        reminderId: record.reminderId,
        performedAt: record.performedAt.toISOString(),
      },
    });
    return true;
  }

  /** Facts cho recommendation (HC-43): sức khỏe, chu kỳ, dịch vụ gợi ý theo loại thiết bị. */
  /** HC-48: toạ độ địa chỉ mặc định của khách để gợi ý chủ động; null khi chưa có địa chỉ. */
  async getSuggestionLocation(userId: string): Promise<{ lat: number; lng: number } | null> {
    const address = await this.repository.findDefaultAddress(userId);
    return address ? { lat: address.lat, lng: address.lng } : null;
  }

  /** HC-48: khách đã đăng ký ít nhất một thiết bị, đọc theo lô nối tiếp sau `afterUserId`. */
  listSuggestionCandidateUserIds(
    afterUserId: string | undefined,
    limit: number,
  ): Promise<string[]> {
    return this.repository.findCandidateUserIds(afterUserId, limit);
  }

  async listDeviceFacts(userId: string): Promise<DeviceFact[]> {
    const [devices, types] = await Promise.all([
      this.repository.findDevices(userId),
      this.repository.findDeviceTypes(),
    ]);
    const now = new Date();
    return devices.map((device) => {
      const resolved = resolveDeviceType(types, device.type);
      const health = computeDeviceHealth({
        lastServicedAt: device.lastServicedAt,
        createdAt: device.createdAt,
        cycleDays: resolved.cycleDays,
        now,
      });
      return {
        id: device.id,
        name: device.name,
        type: device.type,
        room: device.room,
        health: health.score,
        domain: resolved.domain,
        serviceCode: resolved.serviceCode,
        cycleDays: health.cycleDays,
        daysSinceService: health.daysSinceService,
        overdueDays: health.overdueDays,
        nextServiceAt: health.nextServiceAt,
      };
    });
  }

  /** Nhắc còn mở (PENDING/SCHEDULED) kèm số ngày tới hạn để recommendation chấm điểm. */
  async listOpenReminderFacts(userId: string): Promise<ReminderFact[]> {
    const reminders = await this.repository.findReminders(userId);
    const now = new Date();
    return reminders
      .filter((reminder) => reminder.status !== 'DONE')
      .map((reminder) => ({
        id: reminder.id,
        deviceId: reminder.deviceId,
        deviceName: reminder.device?.name ?? null,
        title: reminder.title,
        domain: reminder.domain,
        dueDate: reminder.dueDate,
        daysUntilDue: daysUntilDue(reminder.dueDate, now),
        isOverdue: isReminderOverdue(reminder.status, reminder.dueDate, now),
      }));
  }

  private async requireOwnedDevice(
    userId: string,
    deviceId: string,
    tx?: DbClient,
  ): Promise<Device> {
    const device = await this.repository.findOwnedDevice(userId, deviceId, tx);
    if (!device) throw AppException.notFound('Không tìm thấy thiết bị');
    return device;
  }

  private async requireOwnedReminder(
    userId: string,
    reminderId: string,
    tx?: DbClient,
  ): Promise<ReminderRow> {
    const reminder = await this.repository.findOwnedReminder(userId, reminderId, tx);
    if (!reminder) throw AppException.notFound('Không tìm thấy nhắc việc');
    return reminder;
  }

  private async requireOwnedAddress(
    userId: string,
    addressId: string,
    tx: DbClient | undefined,
  ): Promise<Address> {
    const address = await this.repository.findOwnedAddress(userId, addressId, tx);
    // 404 (không phải 403) để không lộ việc id thuộc người khác (CLAUDE.md quy tắc 3).
    if (!address) throw AppException.notFound('Không tìm thấy địa chỉ');
    return address;
  }
}

export interface DeviceFact {
  id: string;
  name: string;
  type: string;
  room: string | null;
  health: number;
  domain: ServiceDomain;
  serviceCode: string | null;
  cycleDays: number;
  daysSinceService: number;
  overdueDays: number;
  nextServiceAt: Date;
}

export interface ReminderFact {
  id: string;
  deviceId: string | null;
  deviceName: string | null;
  title: string;
  domain: ServiceDomain;
  dueDate: Date;
  daysUntilDue: number;
  isOverdue: boolean;
}

/** YYYY-MM-DD -> Date ở 00:00 UTC (cùng cách lưu cột `date` của Postgres). */
function parseDateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function toOwnedAddressSnapshot(address: Address): OwnedAddressSnapshot {
  return {
    id: address.id,
    label: address.label,
    line1: address.line1,
    ward: address.ward,
    district: address.district,
    city: address.city,
    lat: address.lat,
    lng: address.lng,
  };
}
