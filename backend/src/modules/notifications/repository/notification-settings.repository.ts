import { Injectable } from '@nestjs/common';
import type { NotificationPreferences } from '@homecare/shared';
import { PrismaService } from '../../../common/prisma/prisma.service';

const preferenceSelect = { visitReminder: true, quote: true, maintenanceDue: true } as const;

/** Per-user notification preferences and per-session push tokens. */
@Injectable()
export class NotificationSettingsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findPreferences(userId: string): Promise<NotificationPreferences | null> {
    return this.prisma.notificationPreference.findUnique({
      where: { userId },
      select: preferenceSelect,
    });
  }

  savePreferences(
    userId: string,
    preferences: NotificationPreferences,
  ): Promise<NotificationPreferences> {
    return this.prisma.notificationPreference.upsert({
      where: { userId },
      create: { userId, ...preferences },
      update: preferences,
      select: preferenceSelect,
    });
  }

  /** One token per session; a token that moves to a new session leaves the old one. */
  async savePushToken(userId: string, sessionId: string, token: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.pushToken.deleteMany({ where: { token, sessionId: { not: sessionId } } }),
      this.prisma.pushToken.upsert({
        where: { sessionId },
        create: { sessionId, userId, token },
        update: { userId, token },
      }),
    ]);
  }

  async deletePushToken(sessionId: string): Promise<void> {
    await this.prisma.pushToken.deleteMany({ where: { sessionId } });
  }
}
