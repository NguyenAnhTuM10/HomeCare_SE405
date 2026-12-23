/**
 * HC-70: job định kỳ tạo nhắc bảo trì theo chu kỳ từng loại thiết bị (chạy trong worker).
 * Idempotent: khóa `sourceKey` theo thiết bị + hạn chu kỳ, bỏ qua khi thiết bị đã có nhắc đang mở.
 * Mỗi lần tạo mới ghi lịch sử, audit và Outbox `device.maintenance_due` trong cùng transaction.
 */
import { Injectable } from '@nestjs/common';
import { deviceMaintenanceDueSchema } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Device } from '../../../generated/prisma/client';
import { resolveDeviceType } from '../domain/device-type';
import {
  isMaintenanceDue,
  maintenanceDueDate,
  overdueDays,
  reminderSourceKey,
} from '../domain/maintenance-schedule';
import { ProfileRepository } from '../repository/profile.repository';

const BATCH_SIZE = 200;

export interface MaintenanceReminderRunResult {
  scanned: number;
  created: number;
  skipped: number;
}

@Injectable()
export class MaintenanceReminderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: ProfileRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  /** Quét toàn bộ thiết bị; gọi lại nhiều lần an toàn vì khóa idempotent và kiểm nhắc đang mở. */
  async runDueReminders(now = new Date()): Promise<MaintenanceReminderRunResult> {
    const types = await this.repository.findDeviceTypes();
    const result: MaintenanceReminderRunResult = { scanned: 0, created: 0, skipped: 0 };
    let cursorId: string | undefined;
    for (;;) {
      const devices = await this.repository.findDeviceBatch(cursorId, BATCH_SIZE);
      if (devices.length === 0) break;
      cursorId = devices[devices.length - 1]!.id;
      for (const device of devices) {
        result.scanned += 1;
        const resolved = resolveDeviceType(types, device.type);
        const dueDate = maintenanceDueDate(device, resolved.cycleDays);
        if (!isMaintenanceDue(dueDate, now)) continue;
        const created = await this.prisma.$transaction((tx) =>
          this.createIfNeeded(device, resolved, dueDate, now, tx),
        );
        if (created) result.created += 1;
        else result.skipped += 1;
      }
      if (devices.length < BATCH_SIZE) break;
    }
    return result;
  }

  private async createIfNeeded(
    device: Device,
    resolved: ReturnType<typeof resolveDeviceType>,
    dueDate: Date,
    now: Date,
    tx: DbClient,
  ): Promise<boolean> {
    const open = await this.repository.findOpenReminderForDevice(device.id, tx);
    if (open) return false;
    const sourceKey = reminderSourceKey(device.id, dueDate);
    const [reminder] = await this.repository.createAutoReminder(
      {
        userId: device.userId,
        deviceId: device.id,
        title: `Bảo trì ${device.name}`,
        type: 'Bảo trì',
        domain: resolved.domain,
        dueDate,
        status: 'PENDING',
        note: `Tự động theo chu kỳ ${resolved.cycleDays} ngày`,
        sourceKey,
      },
      tx,
    );
    if (!reminder) return false;

    await this.repository.addReminderHistory(
      {
        reminderId: reminder.id,
        userId: device.userId,
        from: null,
        to: 'PENDING',
        note: 'Tạo tự động theo chu kỳ bảo trì',
      },
      tx,
    );
    const payload = deviceMaintenanceDueSchema.parse({
      userId: device.userId,
      deviceId: device.id,
      deviceName: device.name,
      reminderId: reminder.id,
      dueDate: dueDate.toISOString().slice(0, 10),
      cycleDays: resolved.cycleDays,
    });
    await this.audit.record(
      {
        action: 'profile.maintenance_reminder_created',
        entityType: 'reminder',
        entityId: reminder.id,
        actorId: null,
        actorRole: null,
        metadata: { ...payload, sourceKey, overdueDays: overdueDays(dueDate, now) },
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'device.maintenance_due',
      aggregateType: 'reminder',
      aggregateId: reminder.id,
      payload,
    });
    return true;
  }
}
