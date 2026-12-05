import { Counter, Histogram } from 'prom-client';
import { metricsRegistry } from '../../common/metrics/metrics';

export const queueJobsTotal = new Counter({
  name: 'queue_jobs_total',
  help: 'Processed queue jobs by outcome (completed | failed | invalid)',
  labelNames: ['queue', 'job', 'outcome'] as const,
  registers: [metricsRegistry],
});

export const queueJobDuration = new Histogram({
  name: 'queue_job_duration_seconds',
  help: 'Queue job handler duration',
  labelNames: ['queue', 'job'] as const,
  buckets: [0.01, 0.05, 0.1, 0.5, 1, 5, 15, 60],
  registers: [metricsRegistry],
});
