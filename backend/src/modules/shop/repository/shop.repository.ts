/**
 * Repository gian hàng và hồ sơ mở shop: chỗ duy nhất đọc ghi hai bảng này. Trả dữ liệu thô, không ném lỗi nghiệp vụ.
 * Phương thức nhận `tx` thì chạy trong giao dịch do service mở.
 */
import { Injectable } from '@nestjs/common';
import { isMissingRow } from '../../../common/prisma/prisma-errors';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma, ShopApplicationStatus, ShopStatus } from '../../../generated/prisma/client';

const publicCount = {
  _count: { select: { products: { where: { status: 'ACTIVE' } } } },
} satisfies Prisma.ShopInclude;
const fullCount = { _count: { select: { products: true } } } satisfies Prisma.ShopInclude;
const latest = [
  { createdAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.ShopOrderByWithRelationInput[];
type Paging = { skip: number; take: number };

@Injectable()
export class ShopRepository {
  constructor(private readonly db: PrismaService) {}

  /** Nộp và duyệt hồ sơ của cùng một chủ phải lần lượt; index riêng vẫn bảo vệ hồ sơ chờ. */
  async lockOwner(ownerId: string, tx: DbClient) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ownerId}, 3))`;
  }

  // ---- Gian hàng ----
  findByOwner(ownerId: string, tx: DbClient = this.db) {
    return tx.shop.findUnique({ where: { ownerId }, include: publicCount });
  }

  findActive(id: string) {
    return this.db.shop.findUnique({ where: { id, status: 'ACTIVE' }, include: publicCount });
  }

  findActiveIdByOwner(ownerId: string) {
    return this.db.shop.findUnique({
      where: { ownerId, status: 'ACTIVE' },
      select: { id: true },
    });
  }

  findOwner(id: string) {
    return this.db.shop.findUnique({ where: { id }, select: { ownerId: true } });
  }

  findMany(ids: string[], tx: DbClient = this.db) {
    return tx.shop.findMany({ where: { id: { in: ids } } });
  }

  /** Ảnh có đang được dùng công khai ở gian hàng này không: logo, ảnh bìa hoặc sản phẩm đang bán. */
  async usesPhoto(id: string, key: string) {
    const found = await this.db.shop.findFirst({
      where: {
        id,
        status: 'ACTIVE',
        OR: [
          { logoKey: key },
          { coverKey: key },
          { products: { some: { status: 'ACTIVE', photoKeys: { has: key } } } },
        ],
      },
      select: { id: true },
    });
    return found !== null;
  }

  create(data: Prisma.ShopUncheckedCreateInput, tx: DbClient) {
    return tx.shop.create({ data });
  }

  /** `null` khi người này chưa có gian hàng. */
  updateByOwner(ownerId: string, data: Prisma.ShopUpdateInput) {
    return this.db.shop
      .update({ where: { ownerId }, data, include: publicCount })
      .catch((error: unknown) => {
        if (isMissingRow(error)) return null;
        throw error;
      });
  }

  async setStatus(id: string, status: ShopStatus, suspendReason: string | null, tx: DbClient) {
    const [row] = await tx.shop.updateManyAndReturn({
      where: { id },
      data: { status, suspendReason },
    });
    return row ?? null;
  }

  // ---- Hồ sơ mở shop ----
  findLatestApplication(ownerId: string) {
    return this.db.shopApplication.findFirst({ where: { ownerId }, orderBy: latest });
  }

  findApplication(id: string, tx: DbClient) {
    return tx.shopApplication.findUnique({ where: { id } });
  }

  createApplication(data: Prisma.ShopApplicationUncheckedCreateInput, tx: DbClient) {
    return tx.shopApplication.create({ data });
  }

  /** Chỉ hồ sơ còn chờ mới đổi được, nên hai admin bấm cùng lúc thì một người nhận `null`. */
  async decideApplication(
    id: string,
    data: Prisma.ShopApplicationUncheckedUpdateManyInput,
    tx: DbClient,
  ) {
    const [row] = await tx.shopApplication.updateManyAndReturn({
      where: { id, status: 'PENDING' },
      data,
    });
    return row ?? null;
  }

  // ---- Bảng của admin ----
  pageApplications(status: ShopApplicationStatus | undefined, paging: Paging) {
    const where = { status };
    return this.db.$transaction([
      this.db.shopApplication.findMany({ where, ...paging, orderBy: latest }),
      this.db.shopApplication.count({ where }),
    ]);
  }

  pageShops(status: ShopStatus | undefined, paging: Paging) {
    const where = { status };
    return this.db.$transaction([
      this.db.shop.findMany({ where, ...paging, orderBy: latest, include: fullCount }),
      this.db.shop.count({ where }),
    ]);
  }

  findByOwners(ownerIds: string[]) {
    return this.db.shop.findMany({ where: { ownerId: { in: ownerIds } }, include: fullCount });
  }

  findApprovedApplications(ownerIds: string[]) {
    return this.db.shopApplication.findMany({
      where: { ownerId: { in: ownerIds }, status: 'APPROVED' },
    });
  }
}
