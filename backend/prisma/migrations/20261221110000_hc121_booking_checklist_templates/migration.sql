-- HC-121: catalog lưu từng phiên bản checklist để booking giữ nội dung tại thời điểm đặt.
CREATE TABLE "checklist_templates" (
    "id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "checklist_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "checklist_template_items" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL,
    "sort_order" INTEGER NOT NULL,
    CONSTRAINT "checklist_template_items_pkey" PRIMARY KEY ("id")
);

-- Dùng số phiên bản duy nhất theo dịch vụ và mã mục duy nhất trong từng phiên bản.
CREATE UNIQUE INDEX "checklist_templates_service_id_version_key" ON "checklist_templates"("service_id", "version");
CREATE UNIQUE INDEX "checklist_template_items_template_id_code_key" ON "checklist_template_items"("template_id", "code");

ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "checklist_template_items" ADD CONSTRAINT "checklist_template_items_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "checklist_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Cột mới cho phép NULL để lịch cũ vẫn hợp lệ. Khóa ngoại giữ mẫu đã được lịch tham chiếu.
ALTER TABLE "bookings" ADD COLUMN "checklist_template_id" UUID;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_checklist_template_id_fkey" FOREIGN KEY ("checklist_template_id") REFERENCES "checklist_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Index cho khóa ngoại: Postgres không tự tạo, cần cho kiểm tra RESTRICT và truy vấn lịch theo mẫu.
CREATE INDEX "bookings_checklist_template_id_idx" ON "bookings"("checklist_template_id");
