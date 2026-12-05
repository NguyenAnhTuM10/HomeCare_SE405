ALTER TABLE "technician_profiles"
ADD COLUMN "dispatch_suspended" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "technician_profiles"
ADD COLUMN "dispatch_version" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "technician_dispatch_history" (
    "id" UUID NOT NULL,
    "technician_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "suspended" BOOLEAN NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "technician_dispatch_history_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "technician_dispatch_history_technician_id_fkey"
      FOREIGN KEY ("technician_id") REFERENCES "technician_profiles"("user_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "technician_dispatch_history_technician_id_created_at_idx"
ON "technician_dispatch_history"("technician_id", "created_at");

CREATE UNIQUE INDEX "technician_dispatch_history_technician_id_version_key"
ON "technician_dispatch_history"("technician_id", "version");
