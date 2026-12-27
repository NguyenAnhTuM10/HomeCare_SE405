/**
 * Dời đơn mẫu của một khách về chỗ đang trình bày. Chỉ module demo gọi, và chỉ khi bật DEMO_TOOLS.
 * Không đổi trạng thái hay giá nên không đi qua bảng trạng thái.
 */
import { Injectable } from '@nestjs/common';
import type { UserRole } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { BookingRepository, type DemoPlace } from '../repository/booking.repository';

@Injectable()
export class BookingDemoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingRepository,
    private readonly audit: AuditService,
  ) {}

  moveHere(user: { id: string; role: UserRole }, place: DemoPlace) {
    return this.prisma.$transaction(async (tx) => {
      const moved = await this.bookings.moveDemoBookings(user.id, place, tx);
      if (moved)
        await this.audit.record(
          {
            action: 'demo.bookings_moved',
            entityType: 'user',
            entityId: user.id,
            actorId: user.id,
            actorRole: user.role,
            metadata: { moved, district: place.district },
          },
          tx,
        );
      return moved;
    });
  }
}
