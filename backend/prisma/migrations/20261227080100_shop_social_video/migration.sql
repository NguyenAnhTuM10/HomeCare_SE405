-- Chợ nhà cửa: gian hàng, mạng xã hội, video, gắn món vào bài (docs/specs/market.md). Chỉ thêm bảng, cột và khóa.
-- CreateEnum
CREATE TYPE "CommunityVideoStatus" AS ENUM ('PROCESSING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "ResaleCondition" AS ENUM ('LIKE_NEW', 'GOOD', 'WORN');

-- CreateEnum
CREATE TYPE "ShopApplicationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ShopStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "ShopProductStatus" AS ENUM ('DRAFT', 'ACTIVE', 'HIDDEN');


-- AlterTable
ALTER TABLE "community_posts" ADD COLUMN     "listing_id" UUID,
ADD COLUMN     "product_id" UUID,
ADD COLUMN     "video_id" UUID,
ADD COLUMN     "view_count" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "resale_listings" ADD COLUMN     "condition" "ResaleCondition",
ADD COLUMN     "held_until" TIMESTAMPTZ(3),
ADD COLUMN     "model_key" VARCHAR(160),
ADD COLUMN     "sold_at" TIMESTAMPTZ(3),
ADD COLUMN     "title" VARCHAR(120);

-- CreateTable
CREATE TABLE "community_videos" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "status" "CommunityVideoStatus" NOT NULL DEFAULT 'PROCESSING',
    "source_key" TEXT,
    "play_key" TEXT,
    "poster_key" TEXT,
    "duration_seconds" DOUBLE PRECISION,
    "width" INTEGER,
    "height" INTEGER,
    "fail_reason" VARCHAR(200),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_videos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "community_views" (
    "post_id" UUID NOT NULL,
    "viewer_id" UUID NOT NULL,
    "day" DATE NOT NULL,

    CONSTRAINT "community_views_pkey" PRIMARY KEY ("post_id","viewer_id","day")
);

-- CreateTable
CREATE TABLE "shop_applications" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "categories" "ResaleCategory"[],
    "pickup" JSONB NOT NULL,
    "status" "ShopApplicationStatus" NOT NULL DEFAULT 'PENDING',
    "reject_reason" VARCHAR(300),
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shops" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "pickup" JSONB NOT NULL,
    "district" VARCHAR(100) NOT NULL,
    "logo_key" TEXT,
    "cover_key" TEXT,
    "status" "ShopStatus" NOT NULL DEFAULT 'ACTIVE',
    "suspend_reason" VARCHAR(300),
    "rating_sum" INTEGER NOT NULL DEFAULT 0,
    "rating_count" INTEGER NOT NULL DEFAULT 0,
    "sold_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_products" (
    "id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "category" "ResaleCategory" NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "brand" VARCHAR(50) NOT NULL,
    "model" VARCHAR(100),
    "model_key" VARCHAR(160),
    "description" VARCHAR(3000) NOT NULL,
    "photo_keys" TEXT[],
    "status" "ShopProductStatus" NOT NULL DEFAULT 'DRAFT',
    "commission_percent" INTEGER NOT NULL DEFAULT 0,
    "price_min" INTEGER NOT NULL,
    "price_max" INTEGER NOT NULL,
    "rating_sum" INTEGER NOT NULL DEFAULT 0,
    "rating_count" INTEGER NOT NULL DEFAULT 0,
    "sold_count" INTEGER NOT NULL DEFAULT 0,
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shop_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_variants" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "label" VARCHAR(40) NOT NULL,
    "price" INTEGER NOT NULL,
    "available" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "social_profiles" (
    "user_id" UUID NOT NULL,
    "public_id" UUID NOT NULL,
    "display_name" VARCHAR(40),
    "bio" VARCHAR(200) NOT NULL DEFAULT '',
    "avatar_key" TEXT,
    "cover_key" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "social_profiles_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "social_follows" (
    "follower_id" UUID NOT NULL,
    "following_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "social_follows_pkey" PRIMARY KEY ("follower_id","following_id")
);

-- CreateTable
CREATE TABLE "showcase_items" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "product_id" UUID,
    "listing_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "showcase_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral_clicks" (
    "id" UUID NOT NULL,
    "buyer_id" UUID NOT NULL,
    "referrer_id" UUID NOT NULL,
    "product_id" UUID,
    "listing_id" UUID,
    "post_id" UUID,
    "rate_percent" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "referral_clicks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "direct_threads" (
    "id" UUID NOT NULL,
    "user_a" UUID NOT NULL,
    "user_b" UUID NOT NULL,
    "last_message_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "direct_threads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "direct_messages" (
    "id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "client_message_id" UUID NOT NULL,
    "body" VARCHAR(1000) NOT NULL DEFAULT '',
    "product_id" UUID,
    "listing_id" UUID,
    "post_id" UUID,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "direct_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "community_videos_owner_id_created_at_idx" ON "community_videos"("owner_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "community_videos_status_created_at_idx" ON "community_videos"("status", "created_at");

-- CreateIndex
CREATE INDEX "shop_applications_owner_id_created_at_idx" ON "shop_applications"("owner_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "shop_applications_status_created_at_idx" ON "shop_applications"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "shops_owner_id_key" ON "shops"("owner_id");

-- CreateIndex
CREATE INDEX "shop_products_status_published_at_id_idx" ON "shop_products"("status", "published_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "shop_products_shop_id_created_at_idx" ON "shop_products"("shop_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "shop_products_category_model_key_idx" ON "shop_products"("category", "model_key");

-- CreateIndex
CREATE UNIQUE INDEX "shop_variants_product_id_label_key" ON "shop_variants"("product_id", "label");

-- CreateIndex
CREATE UNIQUE INDEX "social_profiles_public_id_key" ON "social_profiles"("public_id");

-- CreateIndex
CREATE INDEX "social_follows_following_id_created_at_idx" ON "social_follows"("following_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "social_follows_follower_id_created_at_idx" ON "social_follows"("follower_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "showcase_items_owner_id_created_at_id_idx" ON "showcase_items"("owner_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "showcase_items_owner_id_product_id_key" ON "showcase_items"("owner_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "showcase_items_owner_id_listing_id_key" ON "showcase_items"("owner_id", "listing_id");

-- CreateIndex
CREATE INDEX "referral_clicks_buyer_id_product_id_created_at_idx" ON "referral_clicks"("buyer_id", "product_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "referral_clicks_buyer_id_listing_id_created_at_idx" ON "referral_clicks"("buyer_id", "listing_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "referral_clicks_referrer_id_created_at_idx" ON "referral_clicks"("referrer_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "direct_threads_user_b_last_message_at_idx" ON "direct_threads"("user_b", "last_message_at" DESC);

-- CreateIndex
CREATE INDEX "direct_threads_user_a_last_message_at_idx" ON "direct_threads"("user_a", "last_message_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "direct_threads_user_a_user_b_key" ON "direct_threads"("user_a", "user_b");

-- CreateIndex
CREATE INDEX "direct_messages_thread_id_created_at_id_idx" ON "direct_messages"("thread_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "direct_messages_thread_id_sender_id_client_message_id_key" ON "direct_messages"("thread_id", "sender_id", "client_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "community_posts_video_id_key" ON "community_posts"("video_id");

-- CreateIndex
CREATE INDEX "community_posts_product_id_idx" ON "community_posts"("product_id");

-- CreateIndex
CREATE INDEX "community_posts_listing_id_idx" ON "community_posts"("listing_id");

-- CreateIndex
CREATE INDEX "resale_listings_category_model_key_idx" ON "resale_listings"("category", "model_key");

-- AddForeignKey
ALTER TABLE "community_posts" ADD CONSTRAINT "community_posts_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "community_videos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_views" ADD CONSTRAINT "community_views_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "community_posts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_products" ADD CONSTRAINT "shop_products_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_variants" ADD CONSTRAINT "shop_variants_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "shop_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "direct_messages" ADD CONSTRAINT "direct_messages_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "direct_threads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Luật Prisma chưa mô tả được (docs/specs/market.md mục 2, 3, 4).
-- Tồn không bao giờ âm, giá dương, hoa hồng 0 đến 20%.
ALTER TABLE "shop_variants" ADD CONSTRAINT "shop_variants_stock_price_check" CHECK ("available" >= 0 AND "price" > 0);
ALTER TABLE "shop_products" ADD CONSTRAINT "shop_products_commission_check" CHECK ("commission_percent" BETWEEN 0 AND 20);
-- Mỗi người một hồ sơ mở shop đang chờ.
CREATE UNIQUE INDEX "shop_applications_one_pending" ON "shop_applications"("owner_id") WHERE "status" = 'PENDING';
-- Trỏ tới đúng một món: sản phẩm mới hoặc tin đồ cũ. Bài viết và tin nhắn được phép không gắn món.
ALTER TABLE "showcase_items" ADD CONSTRAINT "showcase_items_one_item_check" CHECK (num_nonnulls("product_id", "listing_id") = 1);
ALTER TABLE "referral_clicks" ADD CONSTRAINT "referral_clicks_one_item_check" CHECK (num_nonnulls("product_id", "listing_id") = 1);
ALTER TABLE "referral_clicks" ADD CONSTRAINT "referral_clicks_not_self_check" CHECK ("buyer_id" <> "referrer_id");
ALTER TABLE "community_posts" ADD CONSTRAINT "community_posts_one_item_check" CHECK (num_nonnulls("product_id", "listing_id") <= 1);
ALTER TABLE "direct_messages" ADD CONSTRAINT "direct_messages_one_item_check" CHECK (num_nonnulls("product_id", "listing_id") <= 1);
-- Không tự theo dõi; mỗi cặp bạn bè chỉ có một cuộc trò chuyện dù ai mở trước.
ALTER TABLE "social_follows" ADD CONSTRAINT "social_follows_not_self_check" CHECK ("follower_id" <> "following_id");
ALTER TABLE "direct_threads" ADD CONSTRAINT "direct_threads_order_check" CHECK ("user_a" < "user_b");
