CREATE INDEX "ledger_technician_date_id_idx"
ON "technician_ledger_entries" ("technician_id", "created_at", "id");
