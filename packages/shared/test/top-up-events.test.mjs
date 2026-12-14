/** Hợp đồng payload ba sự kiện nạp tiền trả nợ (HC-107): đúng trường thì nhận, thừa hoặc thiếu thì từ chối. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import shared from '../dist/index.js';

const {
  technicianTopUpCreatedEventSchema,
  technicianTopUpFailedEventSchema,
  technicianTopUpSucceededEventSchema,
} = shared;
const topUpId = '019b2731-6a12-7d01-8abc-123456789abc';
const technicianId = '019b2731-6a12-7d01-8abc-123456789abd';
const entryId = '019b2731-6a12-7d01-8abc-123456789abe';
const at = '2026-12-13T10:00:00.000Z';

const cases = [
  [technicianTopUpCreatedEventSchema, { topUpId, technicianId, amount: 1000, expiresAt: at }],
  [technicianTopUpFailedEventSchema, { topUpId, technicianId, status: 'CANCELLED' }],
  [
    technicianTopUpSucceededEventSchema,
    { topUpId, technicianId, entryId, amount: 1000, paidAt: at },
  ],
];

test('accepts exact top-up payloads and rejects extra or missing fields', () => {
  for (const [schema, payload] of cases) {
    assert.deepEqual(schema.parse(payload), payload);
    assert.equal(schema.safeParse({ ...payload, extra: true }).success, false);
    assert.equal(schema.safeParse({ ...payload, topUpId: undefined }).success, false);
  }
});
