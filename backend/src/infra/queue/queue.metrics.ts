/**
 * Metric Prometheus của queue (HC-86, PR #38), `IdempotentProcessor` ghi, scrape ở `/metrics`.
 * Chỉ worker xử lý job nên chỉ metric của process worker tăng.
 */
import { Counter, Histogram } from 'prom-client';
import { metricsRegistry } from '../../common/metrics/metrics';

// Đếm số job theo kết quả (completed | failed | invalid) để nhìn tỷ lệ lỗi.
export const queueJobsTotal = new Counter({
  name: 'queue_jobs_total',
  help: 'Processed queue jobs by outcome (completed | failed | invalid)',
  labelNames: ['queue', 'job', 'outcome'] as const,
  registers: [metricsRegistry],
});

// Phân bố thời gian chạy `handle`, giúp phát hiện job chậm.
export const queueJobDuration = new Histogram({
  name: 'queue_job_duration_seconds',
  help: 'Queue job handler duration',
  labelNames: ['queue', 'job'] as const,
  buckets: [0.01, 0.05, 0.1, 0.5, 1, 5, 15, 60],
  registers: [metricsRegistry],
});
