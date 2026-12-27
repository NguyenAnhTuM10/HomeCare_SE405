/**
 * Đặt thợ vào chỗ đang trình bày: thêm quận vào khu vực phục vụ, ghi vị trí mới nhất, bật nhận việc.
 * Chỉ module demo gọi, và chỉ khi bật DEMO_TOOLS; bình thường khu vực phục vụ do admin quản lý.
 */
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../../common/audit/audit.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { placeTechnician } from '../repository/technician-place';
import { TechnicianService } from '../technician.service';

@Injectable()
export class TechnicianDemoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly technicians: TechnicianService,
    private readonly audit: AuditService,
  ) {}

  async standBy(technicianId: string, place: { lat: number; lng: number; district: string }) {
    await this.prisma.$transaction(async (tx) => {
      await placeTechnician(tx, technicianId, place);
      await this.audit.record(
        {
          action: 'demo.technician_placed',
          entityType: 'TechnicianProfile',
          entityId: technicianId,
          actorId: technicianId,
          actorRole: 'TECHNICIAN',
          metadata: { district: place.district },
        },
        tx,
      );
    });
    await this.technicians.setOnline(technicianId, true);
  }
}
