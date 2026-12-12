import assert from 'node:assert/strict';
import { test } from 'node:test';
import shared from '../dist/index.js';

const { isMobilePaymentReturnUrl, mobilePaymentReturnUrl, mobileDebtPaymentReturnUrl } = shared;
const bookingId = '019b2731-6a12-7d01-8abc-123456789abc';
const debtId = '019b2731-6a12-7d01-8abc-123456789abd';

test('allows only exact mobile booking and debt return URLs', () => {
  assert.equal(isMobilePaymentReturnUrl(new URL(mobilePaymentReturnUrl(bookingId))), true);
  assert.equal(isMobilePaymentReturnUrl(new URL(mobileDebtPaymentReturnUrl(debtId))), true);
  for (const url of [
    `${mobileDebtPaymentReturnUrl(debtId)}&next=https://example.test`,
    `${mobilePaymentReturnUrl(bookingId)}&debtId=${debtId}`,
    'homecare://customer/payment?debtId=invalid',
    `https://example.test/?debtId=${debtId}`,
  ])
    assert.equal(isMobilePaymentReturnUrl(new URL(url)), false);
});
