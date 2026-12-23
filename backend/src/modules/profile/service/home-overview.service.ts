import { Injectable } from '@nestjs/common';
import type { CustomerHomeOverview } from '@homecare/shared';
import { BookingQueryService } from '../../booking';
import { RecentPaymentService } from '../../payments';
import { buildHomeAlerts } from '../domain/home-alerts';
import { ProfileService } from './profile.service';

const LOW_HEALTH = 70;
const MAX_ALERTS = 5;
const MAX_DEVICES = 3;

/**
 * HC-98: tổng quan trang chủ khách hàng — gom dữ liệu tài khoản của chính khách qua cổng công khai
 * của profile/booking/payments. Mọi truy vấn đều lọc theo userId (quy tắc 3); không gọi API gợi ý.
 */
@Injectable()
export class HomeOverviewService {
  constructor(
    private readonly profile: ProfileService,
    private readonly bookings: BookingQueryService,
    private readonly recentPayments: RecentPaymentService,
  ) {}

  async getOverview(userId: string): Promise<CustomerHomeOverview> {
    const [devices, reminders, upcoming, payments] = await Promise.all([
      this.profile.listDevices(userId),
      this.profile.listReminders(userId),
      this.bookings.getCustomerUpcomingOverview(userId, 4),
      this.recentPayments.getRecentForCustomer(userId, 3),
    ]);
    const now = new Date();
    const alerts = buildHomeAlerts(devices, reminders, now);
    const devicesNeedingAttention = devices.filter((device) => device.health < LOW_HEALTH).length;

    return {
      generatedAt: now.toISOString(),
      stats: {
        devices: devices.length,
        devicesNeedingAttention,
        alerts: alerts.length,
        upcomingBookings: upcoming.total,
        recentPayments: payments.total,
      },
      devices: [...devices]
        .sort((a, b) => a.health - b.health || a.name.localeCompare(b.name))
        .slice(0, MAX_DEVICES)
        .map((device) => ({
          id: device.id,
          name: device.name,
          room: device.room,
          status: device.status,
          health: device.health,
          tone: device.tone,
          nextService: device.nextService,
        })),
      alerts: alerts.slice(0, MAX_ALERTS),
      upcomingBookings: upcoming.items.map((item) => ({
        id: item.id,
        code: item.code,
        serviceTitle: item.service.title,
        domain: item.service.domain,
        scheduledStart: item.scheduledStart,
        status: item.status,
        addressLabel: item.address.label,
      })),
      recentPayments: payments.items,
    };
  }
}
