-- CreateEnum
CREATE TYPE "ChatMaskKind" AS ENUM ('PHONE', 'LINK');

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "technician_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "sender_role" "UserRole" NOT NULL,
    "body" TEXT NOT NULL,
    "masked_kinds" "ChatMaskKind"[],
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "chat_messages_booking_id_technician_id_created_at_id_idx" ON "chat_messages"("booking_id", "technician_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "chat_messages_sender_id_idx" ON "chat_messages"("sender_id");
