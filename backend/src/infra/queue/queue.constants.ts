import type { Queue } from 'bullmq';
import type Redis from 'ioredis';

/** Dedicated ioredis connection for BullMQ (needs `maxRetriesPerRequest: null`, unlike `REDIS`). */
export const QUEUE_CONNECTION = Symbol('QUEUE_CONNECTION');
export type QueueConnection = Redis;

/** `@Inject(getQueueToken('payments'))` or the shorthand `@InjectQueue('payments')`. */
export const getQueueToken = (name: string): string => `QUEUE:${name}`;

export type JobQueue = Queue;
