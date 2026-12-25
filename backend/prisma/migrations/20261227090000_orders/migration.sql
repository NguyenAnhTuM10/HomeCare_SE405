-- Đơn hàng, chỉ thêm bảng và kiểu mới.
CREATE TYPE "SellerOrderStatus" AS ENUM ('PENDING_PAYMENT','AWAITING_PICKUP','SHIPPING','DELIVERED','COMPLETED','CANCELLED','RETURNED');
CREATE TYPE "OrderChannel" AS ENUM ('SHOP','RESALE');
CREATE TYPE "ReservationStatus" AS ENUM ('HELD','CONSUMED','RELEASED');
CREATE TYPE "CommissionStatus" AS ENUM ('RESERVED','PENDING','AVAILABLE','CANCELLED');
CREATE TYPE "ReturnStatus" AS ENUM ('OPEN','REVIEWING','RETURNING','REFUNDING','REFUNDED','REJECTED');
CREATE TYPE "ReturnReason" AS ENUM ('WRONG_ITEM','COUNTERFEIT','DEFECT','DAMAGED_IN_TRANSIT','CHANGE_OF_MIND');
CREATE TYPE "ShipmentStage" AS ENUM ('PICKED_UP','IN_TRANSIT','DELIVERED','RETURNING','RETURNED');
CREATE TYPE "OrderAccount" AS ENUM ('GATEWAY','ESCROW','CARRIER','SELLER','PLATFORM','FUND','COMMISSION','REFUND_PAYABLE','PLATFORM_EXPENSE','CARRIER_RECEIVABLE');
CREATE TYPE "OrderRefundStatus" AS ENUM ('PENDING','SUCCEEDED','FAILED');

CREATE TABLE "carts" (
  "id" UUID NOT NULL PRIMARY KEY,
  "buyer_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "item_id" UUID NOT NULL,
  "variant_id" UUID,
  "qty" INTEGER NOT NULL,
  "seen_price" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "carts_buyer_id_variant_id_key" ON "carts" ("buyer_id","variant_id");

CREATE TABLE "orders" (
  "id" UUID NOT NULL PRIMARY KEY,
  "buyer_id" UUID NOT NULL,
  "address" JSONB NOT NULL,
  "total" INTEGER NOT NULL,
  "hold_until" TIMESTAMPTZ(3) NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "orders_buyer_id_idempotency_key_key" ON "orders" ("buyer_id","idempotency_key");
CREATE INDEX "orders_hold_until_idx" ON "orders" ("hold_until");

CREATE TABLE "seller_orders" (
  "id" UUID NOT NULL PRIMARY KEY,
  "order_id" UUID NOT NULL,
  "seller_id" UUID NOT NULL,
  "channel" "OrderChannel" NOT NULL,
  "status" "SellerOrderStatus" NOT NULL,
  "subtotal" INTEGER NOT NULL,
  "shipping" INTEGER NOT NULL,
  "protection" INTEGER NOT NULL,
  "total" INTEGER NOT NULL,
  "platform_fee" INTEGER NOT NULL,
  "seller_net" INTEGER NOT NULL,
  "tracking_no" TEXT,
  "delivered_at" TIMESTAMPTZ(3),
  "report_until" TIMESTAMPTZ(3),
  "held_for_return" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "seller_orders_order_id_seller_id_channel_key" ON "seller_orders" ("order_id","seller_id","channel");
CREATE UNIQUE INDEX "seller_orders_tracking_no_key" ON "seller_orders" ("tracking_no");
CREATE INDEX "seller_orders_status_report_until_idx" ON "seller_orders" ("status","report_until");
CREATE INDEX "seller_orders_seller_id_idx" ON "seller_orders" ("seller_id");

CREATE TABLE "order_items" (
  "id" UUID NOT NULL PRIMARY KEY,
  "seller_order_id" UUID NOT NULL,
  "listing_id" UUID,
  "product_id" UUID,
  "variant_id" UUID,
  "qty" INTEGER NOT NULL,
  "unit_price" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "variant_label" TEXT,
  "photo_key" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("seller_order_id") REFERENCES "seller_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "order_items_seller_order_id_idx" ON "order_items" ("seller_order_id");

CREATE TABLE "reservations" (
  "id" UUID NOT NULL PRIMARY KEY,
  "order_item_id" UUID NOT NULL,
  "listing_id" UUID,
  "variant_id" UUID,
  "qty" INTEGER NOT NULL,
  "status" "ReservationStatus" NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "reservations_order_item_id_key" ON "reservations" ("order_item_id");
CREATE INDEX "reservations_status_expires_at_idx" ON "reservations" ("status","expires_at");

CREATE TABLE "order_payments" (
  "id" UUID NOT NULL PRIMARY KEY,
  "order_id" UUID NOT NULL,
  "amount" INTEGER NOT NULL,
  "provider" TEXT NOT NULL,
  "txn_ref" TEXT NOT NULL,
  "provider_txn_no" TEXT,
  "status" "PaymentStatus" NOT NULL,
  "paid_at" TIMESTAMPTZ(3),
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "last_queried_at" TIMESTAMPTZ(3),
  "payment_url" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "order_payments_order_id_key" ON "order_payments" ("order_id");
CREATE UNIQUE INDEX "order_payments_txn_ref_key" ON "order_payments" ("txn_ref");
CREATE UNIQUE INDEX "order_payments_provider_txn_no_key" ON "order_payments" ("provider_txn_no");
CREATE INDEX "order_payments_status_created_at_idx" ON "order_payments" ("status","created_at");

CREATE TABLE "order_refunds" (
  "id" UUID NOT NULL PRIMARY KEY,
  "payment_id" UUID NOT NULL,
  "seller_order_id" UUID,
  "amount" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "OrderRefundStatus" NOT NULL,
  "provider_refund_ref" TEXT,
  "succeeded_at" TIMESTAMPTZ(3),
  "next_attempt_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("payment_id") REFERENCES "order_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("seller_order_id") REFERENCES "seller_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "order_refunds_seller_order_id_key" ON "order_refunds" ("seller_order_id");
CREATE INDEX "order_refunds_status_next_attempt_at_idx" ON "order_refunds" ("status","next_attempt_at");
CREATE INDEX "order_refunds_payment_id_idx" ON "order_refunds" ("payment_id");

CREATE TABLE "order_ledger_entries" (
  "id" UUID NOT NULL PRIMARY KEY,
  "payment_id" UUID NOT NULL,
  "seller_order_id" UUID,
  "source_key" TEXT NOT NULL,
  "debit" "OrderAccount" NOT NULL,
  "credit" "OrderAccount" NOT NULL,
  "amount" INTEGER NOT NULL,
  "owner_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("payment_id") REFERENCES "order_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("seller_order_id") REFERENCES "seller_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "order_ledger_entries_source_key_key" ON "order_ledger_entries" ("source_key");
CREATE INDEX "order_ledger_entries_seller_order_id_idx" ON "order_ledger_entries" ("seller_order_id");
CREATE INDEX "order_ledger_entries_owner_id_idx" ON "order_ledger_entries" ("owner_id");
CREATE INDEX "order_ledger_entries_credit_idx" ON "order_ledger_entries" ("credit");
CREATE INDEX "order_ledger_entries_payment_id_idx" ON "order_ledger_entries" ("payment_id");

CREATE TABLE "commissions" (
  "id" UUID NOT NULL PRIMARY KEY,
  "order_item_id" UUID NOT NULL,
  "referrer_id" UUID NOT NULL,
  "click_id" UUID NOT NULL,
  "rate_percent" INTEGER NOT NULL,
  "amount" INTEGER NOT NULL,
  "status" "CommissionStatus" NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "commissions_order_item_id_key" ON "commissions" ("order_item_id");
CREATE INDEX "commissions_referrer_id_status_idx" ON "commissions" ("referrer_id","status");

CREATE TABLE "shipment_events" (
  "id" UUID NOT NULL PRIMARY KEY,
  "seller_order_id" UUID NOT NULL,
  "stage" "ShipmentStage" NOT NULL,
  "note" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("seller_order_id") REFERENCES "seller_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "shipment_events_seller_order_id_stage_key" ON "shipment_events" ("seller_order_id","stage");

CREATE TABLE "return_requests" (
  "id" UUID NOT NULL PRIMARY KEY,
  "seller_order_id" UUID NOT NULL,
  "reason" "ReturnReason" NOT NULL,
  "status" "ReturnStatus" NOT NULL,
  "note" TEXT NOT NULL,
  "photo_keys" TEXT[] NOT NULL,
  "respond_by" TIMESTAMPTZ(3) NOT NULL,
  "decision_note" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("seller_order_id") REFERENCES "seller_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "return_requests_seller_order_id_key" ON "return_requests" ("seller_order_id");
CREATE INDEX "return_requests_status_respond_by_idx" ON "return_requests" ("status","respond_by");

CREATE TABLE "order_reviews" (
  "id" UUID NOT NULL PRIMARY KEY,
  "seller_order_id" UUID NOT NULL,
  "rating" INTEGER NOT NULL,
  "comment" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("seller_order_id") REFERENCES "seller_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "order_reviews_seller_order_id_key" ON "order_reviews" ("seller_order_id");

CREATE TABLE "order_status_history" (
  "id" UUID NOT NULL PRIMARY KEY,
  "seller_order_id" UUID NOT NULL,
  "actor_id" UUID,
  "status" "SellerOrderStatus" NOT NULL,
  "return_status" "ReturnStatus",
  "action" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("seller_order_id") REFERENCES "seller_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "order_status_history_seller_order_id_idx" ON "order_status_history" ("seller_order_id");

CREATE UNIQUE INDEX cart_listing ON carts(buyer_id,item_id) WHERE variant_id IS NULL;
CREATE UNIQUE INDEX active_listing ON reservations(listing_id) WHERE status IN ('HELD','CONSUMED');
CREATE UNIQUE INDEX late_refund ON order_refunds(payment_id) WHERE seller_order_id IS NULL;
ALTER TABLE carts ADD CHECK (seen_price >= 0 AND ((kind='LISTING' AND variant_id IS NULL AND qty=1) OR (kind='PRODUCT' AND variant_id IS NOT NULL AND qty>0)));
ALTER TABLE orders ADD CHECK (total>0);
ALTER TABLE seller_orders ADD CHECK (subtotal>0 AND shipping>=0 AND protection>=0 AND total=subtotal+shipping+protection AND platform_fee>=0 AND seller_net>=0);
ALTER TABLE order_items ADD CHECK (unit_price>0 AND ((listing_id IS NOT NULL AND product_id IS NULL AND variant_id IS NULL AND qty=1) OR (listing_id IS NULL AND variant_id IS NOT NULL AND product_id IS NOT NULL AND qty>0)));
ALTER TABLE reservations ADD CHECK (num_nonnulls(listing_id,variant_id)=1 AND qty>0 AND (listing_id IS NULL OR qty=1));
ALTER TABLE order_payments ADD CHECK (amount>0);
ALTER TABLE order_refunds ADD CHECK (amount>0);
ALTER TABLE order_ledger_entries ADD CHECK (amount>0 AND debit<>credit);
ALTER TABLE commissions ADD CHECK (amount>=0 AND rate_percent BETWEEN 1 AND 20);
ALTER TABLE order_reviews ADD CHECK (rating BETWEEN 1 AND 5);
