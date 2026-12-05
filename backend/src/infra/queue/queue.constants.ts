/**
 * Token DI và kiểu dùng chung của kernel queue (HC-86, PR #38). Tách riêng để tránh import vòng.
 */
import type { Queue } from 'bullmq';
import type Redis from 'ioredis';

/** Dedicated ioredis connection for BullMQ (needs `maxRetriesPerRequest: null`, unlike `REDIS`). */
export const QUEUE_CONNECTION = Symbol('QUEUE_CONNECTION');
export type QueueConnection = Redis;

/** `@Inject(getQueueToken('payments'))` or the shorthand `@InjectQueue('payments')`. */
// Tiền tố 'QUEUE:' tránh trùng token DI khác; đây là chuỗi nội bộ của Nest, không phải khóa Redis.
export const getQueueToken = (name: string): string => `QUEUE:${name}`;

export type JobQueue = Queue;
