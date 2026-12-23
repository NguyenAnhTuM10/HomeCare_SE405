-- Sàn đồ cũ, chat và trả giá (docs/specs/resale.md mục 6.8, 6.9, 8). Chỉ thêm bảng nên chạy song song với bản cũ được.
CREATE TYPE "ResaleOfferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CLOSED');

CREATE TABLE "resale_threads" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "buyer_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "last_message_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "resale_threads_pkey" PRIMARY KEY ("id"),
    -- Không ai tự nhắn, tự trả giá cho máy của mình, kể cả khi service có lỗi.
    CONSTRAINT "resale_threads_two_people" CHECK ("buyer_id" <> "seller_id")
);

CREATE TABLE "resale_offers" (
    "id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "buyer_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "listing_price" INTEGER NOT NULL,
    "message" VARCHAR(50),
    "status" "ResaleOfferStatus" NOT NULL DEFAULT 'PENDING',
    "responded_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "resale_offers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "resale_offers_below_price" CHECK ("amount" > 0 AND "amount" < "listing_price")
);

CREATE TABLE "resale_messages" (
    "id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "client_message_id" UUID NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "offer_id" UUID,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "resale_messages_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "resale_threads_listing_id_buyer_id_key" ON "resale_threads"("listing_id", "buyer_id");
CREATE INDEX "resale_threads_buyer_id_last_message_at_id_idx" ON "resale_threads"("buyer_id", "last_message_at" DESC, "id" DESC);
CREATE INDEX "resale_threads_seller_id_last_message_at_id_idx" ON "resale_threads"("seller_id", "last_message_at" DESC, "id" DESC);
CREATE INDEX "resale_offers_listing_id_status_idx" ON "resale_offers"("listing_id", "status");
CREATE INDEX "resale_offers_listing_id_buyer_id_created_at_idx" ON "resale_offers"("listing_id", "buyer_id", "created_at");
-- Mỗi người mua chỉ có một đề nghị còn sống cho mỗi tin, kể cả khi bấm hai lần cùng lúc.
CREATE UNIQUE INDEX "resale_offers_one_active" ON "resale_offers"("listing_id", "buyer_id") WHERE "status" IN ('PENDING', 'ACCEPTED');
CREATE UNIQUE INDEX "resale_messages_offer_id_key" ON "resale_messages"("offer_id");
CREATE UNIQUE INDEX "resale_messages_thread_id_sender_id_client_message_id_key" ON "resale_messages"("thread_id", "sender_id", "client_message_id");
CREATE INDEX "resale_messages_thread_id_created_at_id_idx" ON "resale_messages"("thread_id", "created_at" DESC, "id" DESC);

ALTER TABLE "resale_threads" ADD CONSTRAINT "resale_threads_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "resale_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "resale_offers" ADD CONSTRAINT "resale_offers_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "resale_threads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "resale_messages" ADD CONSTRAINT "resale_messages_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "resale_threads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "resale_messages" ADD CONSTRAINT "resale_messages_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "resale_offers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
