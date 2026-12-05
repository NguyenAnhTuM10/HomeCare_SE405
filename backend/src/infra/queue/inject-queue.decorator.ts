/**
 * Decorator viết tắt để inject `Queue` đã đăng ký bằng `registerQueue` (HC-86, PR #38).
 */
import { Inject } from '@nestjs/common';
import { getQueueToken } from './queue.constants';

/** Injects the producer-side `Queue` registered with `QueueModule.registerQueue({ name })`. */
export const InjectQueue = (name: string): ParameterDecorator => Inject(getQueueToken(name));
