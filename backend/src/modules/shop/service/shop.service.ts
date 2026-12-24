/** Layer service: hồ sơ, gian hàng và quyết định của admin. */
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
import { PrismaService } from '../../../common/prisma/prisma.service';
import { Prisma, type Shop, type ShopApplication } from '../../../generated/prisma/client';
import { UserDirectoryService } from '../../identity';
import { PeopleDirectoryService } from '../../people';
import { ProfileService } from '../../profile';
import { shopPhotoPath, ShopPhotoService } from './shop-photo.service';

const activeProducts = { where: { status: 'ACTIVE' } } as const;
export const shopCount = { _count: { select: { products: activeProducts } } } as const;
const latest = [{ createdAt: 'desc' }, { id: 'desc' }] as const;
const missing = () => AppException.notFound('Không tìm thấy gian hàng');
const exists = () =>
  AppException.conflict('SHOP_EXISTS', 'Bạn đã có gian hàng hoặc hồ sơ đang chờ');

function pickup(value: Prisma.JsonValue) {
  return value as { line: string; ward: string | null; district: string; city: string };
}

function pickupText(value: Prisma.JsonValue) {
  const { line, ward, district, city } = pickup(value);
  return [line, ward, district, city].filter(Boolean).join(', ');
}

function application(row: ShopApplication) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    categories: row.categories,
    pickupText: pickupText(row.pickup),
    status: row.status,
    rejectReason: row.rejectReason,
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
  };
}

export function publicShop(
  row: Shop & { _count: { products: number } },
  viewerId: string,
  ownerPublicId: string,
) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    logoPath: shopPhotoPath(row.id, row.logoKey),
    coverPath: shopPhotoPath(row.id, row.coverKey),
    district: row.district,
    rating: row.ratingCount ? row.ratingSum / row.ratingCount : null,
    ratingCount: row.ratingCount,
    soldCount: row.soldCount,
    productCount: row._count.products,
    ownerPublicId,
    isMine: row.ownerId === viewerId,
  };
}

@Injectable()
export class ShopService {
  constructor(
    private readonly db: PrismaService,
    private readonly profile: ProfileService,
    private readonly users: UserDirectoryService,
    private readonly photos: ShopPhotoService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly people: PeopleDirectoryService,
  ) {}

  async submit(ownerId: string, input: CreateShopApplicationInput) {
    const address = await this.profile.getOwnedAddress(ownerId, input.addressId);
    if (!address) throw AppException.notFound('Không tìm thấy địa chỉ');
    const { line1: line, ward, district, city } = address;
    try {
      return await this.db.$transaction(async (tx) => {
        // Đồng bộ nộp và duyệt theo chủ; index riêng bảo vệ hồ sơ chờ.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ownerId}, 3))`;
        if (await tx.shop.findUnique({ where: { ownerId } })) throw exists();
        const row = await tx.shopApplication.create({
          data: {
            ownerId,
            name: input.name,
            description: input.description,
            categories: [...new Set(input.categories)],
            pickup: { line, ward, district, city },
          },
        });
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
        return application(row);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw exists();
      throw error;
    }
  }

  async mine(ownerId: string) {
    const [row, shop] = await Promise.all([
      this.db.shopApplication.findFirst({ where: { ownerId }, orderBy: [...latest] }),
      this.db.shop.findUnique({ where: { ownerId }, include: shopCount }),
    ]);
    return {
      application: row ? application(row) : null,
      shop: shop
        ? {
            ...publicShop(shop, ownerId, await this.people.publicId(ownerId)),
            status: shop.status,
          }
        : null,
    };
  }

  async update(ownerId: string, input: UpdateShopInput) {
    await this.photos.assertUploaded(
      ownerId,
      [input.logoKey, input.coverKey].filter((key): key is string => Boolean(key)),
    );
    const row = await this.db.shop
      .update({ where: { ownerId }, data: input, include: shopCount })
      .catch((error) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')
          throw missing();
        throw error;
      });
    return {
      ...publicShop(row, ownerId, await this.people.publicId(ownerId)),
      status: row.status,
    };
  }

  async get(id: string, viewerId: string) {
    const row = await this.db.shop.findUnique({
      where: { id, status: 'ACTIVE' },
      include: shopCount,
    });
    if (!row) throw missing();
    return publicShop(row, viewerId, await this.people.publicId(row.ownerId));
  }

  async decide(actorId: string, id: string, input: DecideShopApplicationInput) {
    return this.db.$transaction(async (tx) => {
      const before = await tx.shopApplication.findUnique({ where: { id } });
      if (!before) throw AppException.notFound('Không tìm thấy hồ sơ mở shop');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${before.ownerId}, 3))`;
      const status = input.approve ? 'APPROVED' : 'REJECTED';
      const [row] = await tx.shopApplication.updateManyAndReturn({
        where: { id, status: 'PENDING' },
        data: {
          status,
          decidedAt: new Date(),
          decidedBy: actorId,
          rejectReason: input.approve ? null : input.reason,
        },
      });
      if (!row) throw AppException.conflict('SHOP_APPLICATION_DECIDED', 'Hồ sơ đã được xử lý');
      const shop = input.approve
        ? await tx.shop.create({
            data: {
              ownerId: row.ownerId,
              name: row.name,
              description: row.description,
              pickup: pickup(row.pickup),
              district: pickup(row.pickup).district,
            },
          })
        : null;
      await this.audit.record(
        {
          action: 'shop.application_decided',
          entityType: 'shop_application',
          entityId: id,
          actorId,
          actorRole: 'ADMIN',
          metadata: { status, shopId: shop?.id ?? null },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'shop.application_decided',
        aggregateType: 'shop_application',
        aggregateId: id,
        payload: { applicationId: id, ownerId: row.ownerId, shopId: shop?.id ?? null, status },
      });
      return application(row);
    });
  }

  async suspend(actorId: string, id: string, input: SuspendShopInput) {
    await this.db.$transaction(async (tx) => {
      const status = input.suspended ? 'SUSPENDED' : 'ACTIVE';
      const [row] = await tx.shop.updateManyAndReturn({
        where: { id },
        data: { status, suspendReason: input.suspended ? input.reason : null },
      });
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
    const paging = { skip: (page - 1) * pageSize, take: pageSize, orderBy: [...latest] };
    if (view === 'APPLICATIONS') {
      if (status === 'ACTIVE' || status === 'SUSPENDED')
        return { items: [], page, pageSize, total: 0 };
      const where = { status };
      const [rows, total] = await this.db.$transaction([
        this.db.shopApplication.findMany({ where, ...paging }),
        this.db.shopApplication.count({ where }),
      ]);
      const ids = rows.map((row) => row.ownerId);
      const [owners, shops] = await Promise.all([
        this.users.usersByIds(ids),
        this.db.shop.findMany({
          where: { ownerId: { in: ids } },
          include: { _count: { select: { products: true } } },
        }),
      ]);
      const byOwner = new Map(shops.map((shop) => [shop.ownerId, shop]));
      return {
        page,
        pageSize,
        total,
        items: rows.map((row) => {
          const shop = row.status === 'APPROVED' ? byOwner.get(row.ownerId) : undefined;
          return {
            applicationId: row.id,
            shopId: shop?.id ?? null,
            name: row.name,
            description: row.description,
            ownerName: owners.get(row.ownerId) ?? '',
            pickupText: pickupText(row.pickup),
            categories: row.categories,
            status: row.status,
            reason: row.rejectReason,
            productCount: shop?._count.products ?? 0,
            createdAt: row.createdAt.toISOString(),
          };
        }),
      };
    }
    if (status && status !== 'ACTIVE' && status !== 'SUSPENDED')
      return { items: [], page, pageSize, total: 0 };
    const where = { status };
    const [rows, total] = await this.db.$transaction([
      this.db.shop.findMany({
        where,
        ...paging,
        include: { _count: { select: { products: true } } },
      }),
      this.db.shop.count({ where }),
    ]);
    const ids = rows.map((row) => row.ownerId);
    const [owners, applications] = await Promise.all([
      this.users.usersByIds(ids),
      this.db.shopApplication.findMany({ where: { ownerId: { in: ids }, status: 'APPROVED' } }),
    ]);
    const byOwner = new Map(applications.map((row) => [row.ownerId, row]));
    return {
      page,
      pageSize,
      total,
      items: rows.map((row) => ({
        applicationId: byOwner.get(row.ownerId)?.id ?? null,
        shopId: row.id,
        name: row.name,
        description: row.description,
        ownerName: owners.get(row.ownerId) ?? '',
        pickupText: pickupText(row.pickup),
        categories: byOwner.get(row.ownerId)?.categories ?? [],
        status: row.status,
        reason: row.suspendReason,
        productCount: row._count.products,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }
}
