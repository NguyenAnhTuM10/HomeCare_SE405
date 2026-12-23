import { Injectable } from '@nestjs/common';
import type {
  AdminKpiBookingsQuery,
  AdminKpiBookingsResponse,
  AdminKpiQuery,
  AdminKpiResponse,
} from '@homecare/shared';
import { BookingQueryService } from '../../booking';
import { DisputeMetricsService } from '../../support';
import { buildAdminKpi, filterKpiBookings } from '../domain/kpi.calculator';

/**
 * HC-129: KPI vận hành cho admin — lấy dữ liệu qua cổng công khai của booking (đơn, lịch sử nhận
 * ca/đến nơi, đánh giá) và support (khiếu nại); không query bảng của module khác.
 */
@Injectable()
export class KpiService {
  constructor(
    private readonly bookings: BookingQueryService,
    private readonly disputes: DisputeMetricsService,
  ) {}

  private async load(query: AdminKpiQuery) {
    const facts = await this.bookings.getAdminKpiBookingFacts(
      new Date(query.from),
      new Date(query.to),
    );
    const disputed = await this.disputes.getDisputedBookingIds(facts.map((fact) => fact.id));
    return { facts, disputed: new Set(disputed) };
  }

  async getKpi(query: AdminKpiQuery): Promise<AdminKpiResponse> {
    const { facts, disputed } = await this.load(query);
    return buildAdminKpi(facts, disputed, query.from, query.to);
  }

  async getBookings(query: AdminKpiBookingsQuery): Promise<AdminKpiBookingsResponse> {
    const { facts, disputed } = await this.load(query);
    return filterKpiBookings(facts, disputed, query.metric, query.from, query.to);
  }
}
