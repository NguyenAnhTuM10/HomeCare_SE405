-- CreateEnum
CREATE TYPE "SupportTicketStatus" AS ENUM ('BOT', 'WAITING_STAFF', 'IN_PROGRESS', 'RESOLVED');

-- CreateEnum
CREATE TYPE "SupportActorKind" AS ENUM ('CUSTOMER', 'STAFF', 'BOT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "SupportHandoffReason" AS ENUM ('NO_BOT', 'CUSTOMER_REQUEST', 'MONEY', 'SAFETY', 'BOT_UNRESOLVED', 'STAFF_TAKEOVER');

-- CreateTable
CREATE TABLE "support_tickets" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "booking_id" UUID,
    "status" "SupportTicketStatus" NOT NULL,
    "handoff_reason" "SupportHandoffReason",
    "assignee_id" UUID,
    "last_message_at" TIMESTAMPTZ(3) NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_messages" (
    "id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "sender_kind" "SupportActorKind" NOT NULL,
    "sender_id" UUID,
    "body" TEXT NOT NULL,
    "reply_to_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_ticket_history" (
    "id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "from_status" "SupportTicketStatus",
    "to_status" "SupportTicketStatus" NOT NULL,
    "actor_kind" "SupportActorKind" NOT NULL,
    "actor_id" UUID,
    "reason" "SupportHandoffReason",
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_ticket_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "support_tickets_customer_id_last_message_at_id_idx" ON "support_tickets"("customer_id", "last_message_at", "id");

-- CreateIndex
CREATE INDEX "support_tickets_status_last_message_at_id_idx" ON "support_tickets"("status", "last_message_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "support_messages_reply_to_id_key" ON "support_messages"("reply_to_id");

-- CreateIndex
CREATE INDEX "support_messages_ticket_id_created_at_id_idx" ON "support_messages"("ticket_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "support_ticket_history_ticket_id_created_at_idx" ON "support_ticket_history"("ticket_id", "created_at");

-- AddForeignKey
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_ticket_history" ADD CONSTRAINT "support_ticket_history_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
