import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';

/** How to reach a user. `email` is null for accounts created without one (technician logins). */
export interface UserContact {
  email: string | null;
  fullName: string;
}

/**
 * Read-only facts about users for other modules, so they never query identity's tables.
 * First consumer: notifications (HC-44) for email and push recipients.
 */
@Injectable()
export class UserDirectoryService {
  constructor(private readonly prisma: PrismaService) {}

  technicianContact(id: string) {
    return this.prisma.user.findUnique({
      where: { id, role: 'TECHNICIAN' },
      select: { fullName: true, technicianCode: true, email: true, phone: true },
    });
  }

  /** HC-61: tên và mã KTV cho màn đối soát, không lộ email/SĐT. */
  techniciansByIds(ids: string[]) {
    return this.prisma.user.findMany({
      where: { id: { in: ids }, role: 'TECHNICIAN' },
      select: { id: true, fullName: true, technicianCode: true },
    });
  }

  /** null when there is no such user. */
  getContact(userId: string): Promise<UserContact | null> {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, fullName: true },
    });
  }

  /**
   * The user's signed-in devices: sessions neither revoked (logout, account lock, refresh-token
   * reuse) nor expired. An expired session never comes back: refreshing it is refused.
   */
  async activeSessionIds(userId: string): Promise<string[]> {
    const sessions = await this.prisma.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    return sessions.map((session) => session.id);
  }
}
