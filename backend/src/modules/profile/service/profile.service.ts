import { Injectable } from '@nestjs/common';
import type {
  AddressInput,
  AddressView,
  PaymentMethodView,
  ProfileOptionsResponse,
  ProfileUpdateInput,
  ProfileView,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Address } from '../../../generated/prisma/client';
import { IdentityAccountService, type AuthenticatedUser } from '../../identity';
import { buildPaymentMethods } from '../domain/payment-method.catalog';
import { NOTIFICATION_OPTIONS } from '../domain/profile-options';
import { normalizeAddressInput, toAddressView, toProfileView } from '../mapper/profile.mapper';
import { ProfileRepository } from '../repository/profile.repository';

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

  /** Hàm đọc cho module khác (booking) qua port: trả `null` như "không tìm thấy" để không dò id. */
  async getOwnedAddress(userId: string, addressId: string): Promise<OwnedAddressSnapshot | null> {
    const address = await this.repository.findOwnedAddress(userId, addressId);
    return address ? toOwnedAddressSnapshot(address) : null;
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
