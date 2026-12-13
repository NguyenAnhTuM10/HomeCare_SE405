import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Address } from '../../../generated/prisma/client';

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
}
