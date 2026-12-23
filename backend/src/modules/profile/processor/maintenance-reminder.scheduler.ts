import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AppConfig } from '../../../common/config/app-config';
import {
  MaintenanceReminderRunResult,
  MaintenanceReminderService,
} from '../service/maintenance-reminder.service';

/**
 * HC-70: vòng quét định kỳ chỉ nạp trong ProfileWorkerModule (tiến trình worker).
 * API replica không chạy scheduler này; khóa idempotent trong DB bảo vệ khi có nhiều worker.
 */
@Injectable()
export class MaintenanceReminderScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(MaintenanceReminderScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly reminders: MaintenanceReminderService,
    private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(
      () => void this.tick(),
      this.config.get('MAINTENANCE_REMINDER_POLL_MS'),
    );
    this.timer.unref?.();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Public cho test: một lượt quét, không chạy chồng lượt trước. */
  async tick(): Promise<MaintenanceReminderRunResult | null> {
    if (this.running) return null;
    this.running = true;
    try {
      return await this.reminders.runDueReminders();
    } catch (err) {
      this.logger.error({ err }, 'Maintenance reminder job failed');
      return null;
    } finally {
      this.running = false;
    }
  }
}
