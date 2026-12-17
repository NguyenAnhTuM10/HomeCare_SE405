-- HC-44 PR 2: a push/email delivery with nowhere to go (no signed-in device, no email address).
-- Expand-only: adding an enum value is backward compatible.
ALTER TYPE "DeliveryStatus" ADD VALUE 'SKIPPED';
