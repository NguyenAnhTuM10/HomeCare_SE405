/** Service gian hàng: nộp và duyệt hồ sơ, sửa, treo gian hàng, bảng của admin. Truy vấn nằm ở ShopRepository. */
import { Injectable } from '@nestjs/common';
import type {
  AdminShopPage,
  AdminShopsQuery,
  CreateShopApplicationInput,
  DecideShopApplicationInput,
  SuspendShopInput,
  UpdateShopInput,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { isUniqueViolation } from '../../../common/prisma/prisma-errors';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { UserDirectoryService } from '../../identity';
import { PeopleDirectoryService } from '../../people';
import { ProfileService } from '../../profile';
import {
  adminApplicationRow,
  adminShopRow,
  applicationDto,
  pickupOf,
  shopDto,
} from '../mapper/shop.mapper';
import { ShopRepository } from '../repository/shop.repository';
import { ShopPhotoService } from './shop-photo.service';

const missing = () => AppException.notFound('Không tìm thấy gian hàng');
const exists = () =>
  AppException.conflict('SHOP_EXISTS', 'Bạn đã có gian hàng hoặc hồ sơ đang chờ');

@Injectable()
export class ShopService {
  constructor(
    private readonly db: PrismaService,
    private readonly shops: ShopRepository,
    private readonly profile: ProfileService,
    private readonly users: UserDirectoryService,
    private readonly photos: ShopPhotoService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly people: PeopleDirectoryService,
  ) {}

  async submit(ownerId: string, { addressId, ...input }: CreateShopApplicationInput) {
    const address = await this.profile.getOwnedAddress(ownerId, addressId);
    if (!address) throw AppException.notFound('Không tìm thấy địa chỉ');
    const { line1: line, ward, district, city } = address;
    try {
      return await this.db.$transaction(async (tx) => {
        await this.shops.lockOwner(ownerId, tx);
        if (await this.shops.findByOwner(ownerId, tx)) throw exists();
        const row = await this.shops.createApplication(
          {
            ownerId,
            name: input.name,
            description: input.description,
            categories: [...new Set(input.categories)],
            pickup: { line, ward, district, city },
          },
          tx,
        );
        await this.audit.record(
          {
            action: 'shop.application_submitted',
            entityType: 'shop_application',
            entityId: row.id,
            actorId: ownerId,
            actorRole: 'CUSTOMER',
          },
          tx,
        );
        return applicationDto(row);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw exists();
      throw error;
    }
  }

  async mine(ownerId: string) {
    const [application, shop] = await Promise.all([
      this.shops.findLatestApplication(ownerId),
      this.shops.findByOwner(ownerId),
    ]);
    return {
      application: application && applicationDto(application),
      shop: shop && {
        ...shopDto(shop, ownerId, await this.people.publicId(ownerId)),
        status: shop.status,
      },
    };
  }

  async update(ownerId: string, input: UpdateShopInput) {
    await this.photos.assertUploaded(
      ownerId,
      [input.logoKey, input.coverKey].filter((key): key is string => Boolean(key)),
    );
    const row = await this.shops.updateByOwner(ownerId, input);
    if (!row) throw missing();
    return { ...shopDto(row, ownerId, await this.people.publicId(ownerId)), status: row.status };
  }

  async get(id: string, viewerId: string) {
    const row = await this.shops.findActive(id);
    if (!row) throw missing();
    return shopDto(row, viewerId, await this.people.publicId(row.ownerId));
  }

  async decide(actorId: string, id: string, input: DecideShopApplicationInput) {
    return this.db.$transaction(async (tx) => {
      const before = await this.shops.findApplication(id, tx);
      if (!before) throw AppException.notFound('Không tìm thấy hồ sơ mở shop');
      await this.shops.lockOwner(before.ownerId, tx);
      const status = input.approve ? 'APPROVED' : 'REJECTED';
      const row = await this.shops.decideApplication(
        id,
        {
          status,
          decidedAt: new Date(),
          decidedBy: actorId,
          rejectReason: input.approve ? null : input.reason,
        },
        tx,
      );
      if (!row) throw AppException.conflict('SHOP_APPLICATION_DECIDED', 'Hồ sơ đã được xử lý');
      const pickup = pickupOf(row.pickup);
      const shop = input.approve
        ? await this.shops.create(
            {
              ownerId: row.ownerId,
              name: row.name,
              description: row.description,
              pickup,
              district: pickup.district,
            },
            tx,
          )
        : null;
      const shopId = shop?.id ?? null;
      await this.audit.record(
        {
          action: 'shop.application_decided',
          entityType: 'shop_application',
          entityId: id,
          actorId,
          actorRole: 'ADMIN',
          metadata: { status, shopId },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'shop.application_decided',
        aggregateType: 'shop_application',
        aggregateId: id,
        payload: { applicationId: id, ownerId: row.ownerId, shopId, status },
      });
      return applicationDto(row);
    });
  }

  async suspend(actorId: string, id: string, input: SuspendShopInput) {
    await this.db.$transaction(async (tx) => {
      const status = input.suspended ? 'SUSPENDED' : 'ACTIVE';
      const reason = input.suspended ? (input.reason ?? null) : null;
      const row = await this.shops.setStatus(id, status, reason, tx);
      if (!row) throw missing();
      await this.audit.record(
        {
          action: 'shop.status_changed',
          entityType: 'shop',
          entityId: id,
          actorId,
          actorRole: 'ADMIN',
          metadata: { status, reason: input.reason },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'shop.status_changed',
        aggregateType: 'shop',
        aggregateId: id,
        payload: { shopId: id, ownerId: row.ownerId, status },
      });
    });
  }

  async adminList({ view, status, page, pageSize }: AdminShopsQuery): Promise<AdminShopPage> {
    const paging = { skip: (page - 1) * pageSize, take: pageSize };
    const forShops = status === 'ACTIVE' || status === 'SUSPENDED';
    // Lọc theo trạng thái không thuộc bảng đang xem thì chắc chắn không có dòng nào.
    if (status && forShops !== (view !== 'APPLICATIONS'))
      return { items: [], page, pageSize, total: 0 };
    const { items, total } =
      view === 'APPLICATIONS'
        ? await this.applicationRows(forShops ? undefined : status, paging)
        : await this.shopRows(forShops ? status : undefined, paging);
    return { items, page, pageSize, total };
  }

  private async applicationRows(
    status: Parameters<ShopRepository['pageApplications']>[0],
    paging: { skip: number; take: number },
  ) {
    const [rows, total] = await this.shops.pageApplications(status, paging);
    const ids = rows.map((row) => row.ownerId);
    const [owners, shops] = await Promise.all([
      this.users.usersByIds(ids),
      this.shops.findByOwners(ids),
    ]);
    const byOwner = new Map(shops.map((shop) => [shop.ownerId, shop]));
    const items = rows.map((row) =>
      adminApplicationRow(
        row,
        owners.get(row.ownerId) ?? '',
        row.status === 'APPROVED' ? byOwner.get(row.ownerId) : undefined,
      ),
    );
    return { items, total };
  }

  private async shopRows(
    status: Parameters<ShopRepository['pageShops']>[0],
    paging: { skip: number; take: number },
  ) {
    const [rows, total] = await this.shops.pageShops(status, paging);
    const ids = rows.map((row) => row.ownerId);
    const [owners, applications] = await Promise.all([
      this.users.usersByIds(ids),
      this.shops.findApprovedApplications(ids),
    ]);
    const byOwner = new Map(applications.map((row) => [row.ownerId, row]));
    const items = rows.map((row) =>
      adminShopRow(row, owners.get(row.ownerId) ?? '', byOwner.get(row.ownerId)),
    );
    return { items, total };
  }
}
