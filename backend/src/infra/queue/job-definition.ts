import type { z } from 'zod';

/**
 * Contract of one kind of job, shared by the producer (validates before enqueue) and the
 * processor (validates again before running): which queue, which job name, which payload.
 */
export interface JobDefinition<TSchema extends z.ZodType = z.ZodType> {
  readonly queueName: string;
  /** Dotted name, e.g. `payment.expire` */
  readonly name: string;
  readonly schema: TSchema;
}

export function defineJob<TSchema extends z.ZodType>(
  definition: JobDefinition<TSchema>,
): JobDefinition<TSchema> {
  return definition;
}

/**
 * Builds a deterministic job id from stable business keys: `jobIdOf('payment.expire', paymentId)`.
 * BullMQ rejects ids that are integers or contain ':' so parts are joined with '.'.
 */
export function jobIdOf(...parts: Array<string | number>): string {
  const id = parts.join('.');
  if (id.includes(':')) throw new Error(`Job id must not contain ':' (got "${id}")`);
  return id;
}
