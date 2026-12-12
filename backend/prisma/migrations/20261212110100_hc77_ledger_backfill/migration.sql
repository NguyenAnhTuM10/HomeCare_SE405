BEGIN;

LOCK TABLE "technician_ledger_entries" IN SHARE ROW EXCLUSIVE MODE;

-- HC-62 từng trừ hoàn tiền trực tiếp vào bút toán chưa giải ngân. Dùng audit cùng
-- transaction của HC-62 để khôi phục E và tách đúng từng khoản thu hồi.
CREATE TEMP TABLE hc77_legacy_recoveries ON COMMIT DROP AS
SELECT e.id AS earning_id, r.id AS refund_id, r.succeeded_at,
       (a.metadata->>'amount')::integer AS adjustment
FROM "technician_ledger_entries" e
JOIN "audit_logs" a ON a.entity_id = e.id::text
  AND a.entity_type = 'technician_ledger_entry' AND a.action = 'ledger.earning_reduced'
JOIN "refunds" r ON r.id::text = a.metadata->>'refundId' AND r.payment_id = e.payment_id
WHERE e.kind = 'EARNING' AND e.original_amount <> e.amount
  AND r.status = 'SUCCEEDED' AND r.recover_technician AND r.succeeded_at IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "technician_ledger_entries" e
    LEFT JOIN hc77_legacy_recoveries r ON r.earning_id = e.id
    WHERE e.kind = 'EARNING' AND e.original_amount <> e.amount
    GROUP BY e.id, e.amount, e.original_amount
    HAVING COALESCE(SUM(r.adjustment), 0) <> e.amount::bigint - e.original_amount::bigint
      OR COUNT(r.refund_id) <> COUNT(DISTINCT r.refund_id)
      OR BOOL_OR(r.adjustment IS NULL OR r.adjustment >= 0)
  ) THEN
    RAISE EXCEPTION 'HC-77: legacy earning reductions do not reconcile with refund audit';
  END IF;
END $$;

INSERT INTO "technician_ledger_entries" (
  "id", "technician_id", "booking_id", "payment_id", "kind", "amount", "original_amount",
  "status", "available_at", "released_at", "source_key", "created_at", "updated_at"
)
SELECT r.refund_id, e.technician_id, e.booking_id, e.payment_id, 'REFUND_RECOVERY', r.adjustment,
       e.original_amount, e.status, e.available_at, e.released_at,
       'refund.succeeded:' || r.refund_id, r.succeeded_at, CURRENT_TIMESTAMP
FROM hc77_legacy_recoveries r
JOIN "technician_ledger_entries" e ON e.id = r.earning_id;

UPDATE "technician_ledger_entries" e
SET "amount" = e.original_amount, "updated_at" = CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM hc77_legacy_recoveries r WHERE r.earning_id = e.id);

-- Booking lưu G và khoản thu lưu T. Ưu tiên snapshot E từ thu hồi HC-62 nếu có;
-- với lịch cũ chưa từng ghi E, dùng tỷ lệ hoa hồng hiện hành tại lúc chuyển đổi.
WITH cash_earnings AS (
  SELECT p.id, p.booking_id, p.amount, p.paid_at, b.technician_id,
         COALESCE((
           SELECT r.original_amount FROM "technician_ledger_entries" r
           WHERE r.booking_id = p.booking_id AND r.payment_id = p.id
             AND r.kind = 'REFUND_RECOVERY' AND r.original_amount IS NOT NULL
           ORDER BY r.created_at, r.id LIMIT 1
         ), FLOOR(b.subtotal::numeric * (10000 - COALESCE(s.value, 2000)) / 10000)::integer) AS earning
  FROM "payments" p
  JOIN "bookings" b ON b.id = p.booking_id AND b.technician_id IS NOT NULL
  LEFT JOIN "catalog_settings" s ON s.key = 'COMMISSION_RATE_BP'
  WHERE p.method = 'CASH' AND p.status IN ('SUCCEEDED', 'REFUNDED') AND p.paid_at IS NOT NULL
)
INSERT INTO "technician_ledger_entries" (
  "id", "technician_id", "booking_id", "payment_id", "kind", "amount", "original_amount",
  "status", "available_at", "released_at", "source_key", "created_at", "updated_at"
)
SELECT id, technician_id, booking_id, id, 'CASH_SETTLEMENT', earning - amount, earning,
       'AVAILABLE', paid_at, paid_at, 'payment.cash_confirmed:' || id, paid_at, CURRENT_TIMESTAMP
FROM cash_earnings
ON CONFLICT ("source_key") DO NOTHING;

COMMIT;
