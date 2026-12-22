import { Injectable } from '@nestjs/common';
import { DisputeRepository } from '../repository/dispute.repository';

/** HC-129: cổng đọc công khai của support cho KPI — danh sách booking có khiếu nại. */
@Injectable()
export class DisputeMetricsService {
  constructor(private readonly disputes: DisputeRepository) {}

  getDisputedBookingIds(bookingIds: string[]): Promise<string[]> {
    return this.disputes.findDisputedBookingIds(bookingIds);
  }
}
