import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type {
  Address,
  Device,
  DeviceMaintenance,
  DeviceType,
  MaintenanceReminder,
  ReminderStatus,
} from '../../../generated/prisma/client';
import type { Prisma } from '../../../generated/prisma/client';

/** Các trường client được gửi; toạ độ do app lấy từ bản đồ chứ không do server suy ra. */
export interface AddressData {
  label: string;
  line1: string;
  ward?: string;
  district: string;
  city: string;
  lat: number;
  lng: number;
}

/**
 * HC-21: nơi DUY NHẤT trong module profile nói chuyện với Prisma (quy tắc module-layout).
 * Mọi truy vấn địa chỉ đều kèm `userId` để lọc theo chủ sở hữu (CLAUDE.md quy tắc 3).
 */
@Injectable()
export class ProfileRepository {
  constructor(private readonly prisma: PrismaService) {}

  findAddresses(userId: string) {
    return this.prisma.address.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  findOwnedAddress(userId: string, addressId: string, tx?: DbClient): Promise<Address | null> {
    return (tx ?? this.prisma).address.findFirst({ where: { id: addressId, userId } });
  }

  createAddress(userId: string, data: AddressData, tx: DbClient): Promise<Address> {
    return tx.address.create({
      data: { userId, ...data, ward: data.ward ?? null },
    });
  }

  /** `updateMany` + `userId` để một id của người khác trả về 0 dòng thay vì sửa được. */
  async updateAddress(
    userId: string,
    addressId: string,
    data: AddressData,
    tx: DbClient,
  ): Promise<Address> {
    await tx.address.updateMany({
      where: { id: addressId, userId },
      data: { ...data, ward: data.ward ?? null },
    });
    const updated = await tx.address.findFirst({ where: { id: addressId, userId } });
    if (!updated) throw new Error('Address disappeared during update');
    return updated;
  }

  async deleteAddress(userId: string, addressId: string, tx: DbClient): Promise<void> {
    await tx.address.deleteMany({ where: { id: addressId, userId } });
  }

  findCustomerProfile(userId: string, tx?: DbClient) {
    return (tx ?? this.prisma).customerProfile.findUnique({
      where: { userId },
      select: { defaultAddressId: true },
    });
  }

  /** `null` = chưa chọn địa chỉ mặc định. */
  async findDefaultAddress(userId: string): Promise<Address | null> {
    const profile = await this.findCustomerProfile(userId);
    if (!profile?.defaultAddressId) return null;
    return this.findOwnedAddress(userId, profile.defaultAddressId);
  }

  async setDefaultAddress(userId: string, addressId: string | null, tx?: DbClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.customerProfile.upsert({
      where: { userId },
      create: { userId, defaultAddressId: addressId },
      update: { defaultAddressId: addressId },
    });
  }

  /** Sau khi xoá địa chỉ mặc định, chọn địa chỉ cũ nhất còn lại làm mặc định mới. */
  findFallbackAddress(userId: string, tx?: DbClient): Promise<Address | null> {
    return (tx ?? this.prisma).address.findFirst({
      where: { userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  // -----------------------------------------------------------------------------------------------------------
  // HC-23: thiết bị & nhắc bảo trì. Mọi truy vấn của khách đều kèm userId (CLAUDE.md quy tắc 3).
  // -----------------------------------------------------------------------------------------------------------

  /** Bảng tra nhỏ (vài chục dòng) nên đọc hết; service tự ghép loại thiết bị với chu kỳ. */
  findDeviceTypes(tx?: DbClient): Promise<DeviceType[]> {
    return (tx ?? this.prisma).deviceType.findMany({ orderBy: { type: 'asc' } });
  }

  /** HC-48: danh sách khách có thiết bị, mỗi khách một lần, cho job gợi ý chủ động. */
  async findCandidateUserIds(afterUserId: string | undefined, limit: number): Promise<string[]> {
    const rows = await this.prisma.device.findMany({
      where: afterUserId ? { userId: { gt: afterUserId } } : undefined,
      distinct: ['userId'],
      select: { userId: true },
      orderBy: { userId: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.userId);
  }

  /** HC-70: đọc thiết bị theo lô (con trỏ id) để worker quét định kỳ không tải cả bảng một lúc. */
  findDeviceBatch(cursorId: string | undefined, take: number): Promise<Device[]> {
    return this.prisma.device.findMany({
      where: cursorId ? { id: { gt: cursorId } } : undefined,
      orderBy: { id: 'asc' },
      take,
    });
  }

  /** HC-70: thiết bị đã có nhắc đang mở thì không tạo thêm nhắc tự động. */
  findOpenReminderForDevice(deviceId: string, tx: DbClient) {
    return tx.maintenanceReminder.findFirst({
      where: { deviceId, status: { in: ['PENDING', 'SCHEDULED'] } },
      select: { id: true },
    });
  }

  /** HC-70: `skipDuplicates` theo unique `sourceKey` để hai worker chạy cùng lúc chỉ tạo một nhắc. */
  createAutoReminder(data: Prisma.MaintenanceReminderUncheckedCreateInput, tx: DbClient) {
    return tx.maintenanceReminder.createManyAndReturn({ data: [data], skipDuplicates: true });
  }

  findDevices(userId: string, tx?: DbClient): Promise<Device[]> {
    return (tx ?? this.prisma).device.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  findOwnedDevice(userId: string, deviceId: string, tx?: DbClient): Promise<Device | null> {
    return (tx ?? this.prisma).device.findFirst({ where: { id: deviceId, userId } });
  }

  findDeviceById(deviceId: string, tx?: DbClient): Promise<Device | null> {
    return (tx ?? this.prisma).device.findUnique({ where: { id: deviceId } });
  }

  findDeviceByQrToken(qrToken: string, tx?: DbClient): Promise<Device | null> {
    return (tx ?? this.prisma).device.findUnique({ where: { qrToken } });
  }

  findDeviceMaintenances(deviceId: string, tx?: DbClient): Promise<DeviceMaintenance[]> {
    return (tx ?? this.prisma).deviceMaintenance.findMany({
      where: { deviceId },
      orderBy: [{ performedAt: 'desc' }, { id: 'desc' }],
    });
  }

  createDevice(
    userId: string,
    data: Omit<Prisma.DeviceUncheckedCreateInput, 'userId'>,
    tx: DbClient,
  ): Promise<Device> {
    return tx.device.create({ data: { ...data, userId } });
  }

  async updateDevice(
    userId: string,
    deviceId: string,
    data: Prisma.DeviceUncheckedUpdateManyInput,
    tx: DbClient,
  ): Promise<Device> {
    await tx.device.updateMany({ where: { id: deviceId, userId }, data });
    const updated = await tx.device.findFirst({ where: { id: deviceId, userId } });
    if (!updated) throw new Error('Device disappeared during update');
    return updated;
  }

  /** Cập nhật điểm sức khỏe + mốc bảo trì trong đúng transaction đã ghi lịch sử bảo trì. */
  async setDeviceHealth(
    userId: string,
    deviceId: string,
    data: { healthScore: number; lastServicedAt?: Date },
    tx: DbClient,
  ): Promise<void> {
    await tx.device.updateMany({ where: { id: deviceId, userId }, data });
  }

  /**
   * `false` khi (thiết bị, lịch) đã được ghi. Dùng skipDuplicates thay vì bắt P2002 vì lỗi unique
   * làm hỏng cả transaction Postgres.
   */
  async createDeviceMaintenance(
    data: Prisma.DeviceMaintenanceUncheckedCreateInput,
    tx: DbClient,
  ): Promise<boolean> {
    const result = await tx.deviceMaintenance.createMany({ data: [data], skipDuplicates: true });
    return result.count > 0;
  }

  findReminders(userId: string, tx?: DbClient): Promise<ReminderRow[]> {
    return (tx ?? this.prisma).maintenanceReminder.findMany({
      where: { userId },
      include: reminderDeviceInclude,
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  findOwnedReminder(
    userId: string,
    reminderId: string,
    tx?: DbClient,
  ): Promise<ReminderRow | null> {
    return (tx ?? this.prisma).maintenanceReminder.findFirst({
      where: { id: reminderId, userId },
      include: reminderDeviceInclude,
    });
  }

  createReminder(
    data: Prisma.MaintenanceReminderUncheckedCreateInput,
    tx: DbClient,
  ): Promise<ReminderRow> {
    return tx.maintenanceReminder.create({ data, include: reminderDeviceInclude });
  }

  /**
   * Cập nhật có điều kiện trạng thái đã đọc (`expectedStatus`) để hai request đồng thời không cùng
   * chuyển DONE và ghi trùng lịch sử bảo trì. `null` = thua race hoặc nhắc đã đổi trạng thái.
   */
  async updateReminderStatus(
    userId: string,
    reminderId: string,
    data: {
      status: ReminderStatus;
      bookingId?: string | null;
      completedAt?: Date | null;
    },
    expectedStatus: ReminderStatus,
    tx: DbClient,
  ): Promise<ReminderRow | null> {
    const result = await tx.maintenanceReminder.updateMany({
      where: { id: reminderId, userId, status: expectedStatus },
      data,
    });
    if (result.count === 0) return null;
    return tx.maintenanceReminder.findFirst({
      where: { id: reminderId, userId },
      include: reminderDeviceInclude,
    });
  }

  /**
   * Nhắc theo chu kỳ do hệ thống tạo (`sourceKey` bắt đầu bằng `auto:`) hết ý nghĩa khi máy vừa được bảo
   * trì, vì chu kỳ tính lại từ đầu. Nhắc khách tự tạo thì giữ, vì có thể là việc khác.
   */
  async closeAutoReminders(
    userId: string,
    deviceId: string,
    bookingId: string,
    completedAt: Date,
    tx: DbClient,
  ): Promise<void> {
    const open = await tx.maintenanceReminder.findMany({
      where: { userId, deviceId, status: { not: 'DONE' }, sourceKey: { startsWith: 'auto:' } },
      select: { id: true, status: true },
    });
    for (const { id, status } of open) {
      const data = { status: 'DONE' as const, bookingId, completedAt };
      const updated = await this.updateReminderStatus(userId, id, data, status, tx);
      if (!updated) continue;
      await this.addReminderHistory(
        { reminderId: id, userId, from: status, to: 'DONE', bookingId, note: 'Thợ đã bảo trì' },
        tx,
      );
    }
  }

  addReminderHistory(
    data: Prisma.ReminderHistoryUncheckedCreateInput,
    tx: DbClient,
  ): Promise<void> {
    return tx.reminderHistory.create({ data }).then(() => undefined);
  }
}

const reminderDeviceInclude = { device: { select: { name: true } } } as const;
export type ReminderRow = MaintenanceReminder & { device: { name: string } | null };
