import { Injectable } from '@nestjs/common';
import type { ServiceDomain } from '@homecare/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import type {
  AddOn,
  CatalogSetting,
  RepairRoom,
  RepairUrgency,
  Service,
  Voucher,
} from '../../generated/prisma/client';

/** The only place in the catalog module that talks to Prisma. Returns raw rows, never DTOs. */
@Injectable()
export class CatalogRepository {
  constructor(private readonly prisma: PrismaService) {}

  findActiveServices(domain?: ServiceDomain): Promise<Service[]> {
    return this.prisma.service.findMany({
      where: { isActive: true, ...(domain ? { domain } : {}) },
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
    });
  }

  findActiveServiceById(id: string): Promise<Service | null> {
    return this.prisma.service.findFirst({ where: { id, isActive: true } });
  }

  findActiveAddOns(): Promise<AddOn[]> {
    return this.prisma.addOn.findMany({ where: { isActive: true }, orderBy: { price: 'asc' } });
  }

  /** Time window only; the usage cap compares two columns, which is decided in `catalog.policy`. */
  findVouchersInWindow(now: Date): Promise<Voucher[]> {
    return this.prisma.voucher.findMany({
      where: { startsAt: { lte: now }, endsAt: { gt: now } },
      orderBy: { code: 'asc' },
    });
  }

  findActiveRepairUrgencies(): Promise<RepairUrgency[]> {
    return this.prisma.repairUrgency.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
  }

  findActiveRepairRooms(): Promise<RepairRoom[]> {
    return this.prisma.repairRoom.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
  }

  findSettings(): Promise<CatalogSetting[]> {
    return this.prisma.catalogSetting.findMany();
  }
}
