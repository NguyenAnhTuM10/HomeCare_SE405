-- Ba gói combo cho server đã có danh mục (staging). Database mới thì `services` còn trống, `db:bootstrap` hoặc seed sẽ
-- nạp cùng dữ liệu từ catalog-data.ts, nên ở đây bỏ qua. Mã đã có thì giữ nguyên.
INSERT INTO "services" ("id", "code", "domain", "title", "subtitle", "description", "included_areas", "base_price", "duration_min", "demand_label", "sort_order", "updated_at")
SELECT v.*, now() FROM (VALUES
  (gen_random_uuid(), 'combo-aircon-bathroom', 'CLEANING'::"ServiceDomain", 'Combo máy lạnh + nhà tắm', 'Vệ sinh máy lạnh và nhà tắm trong một lần hẹn', 'Làm sạch dàn lạnh, lưới lọc, rồi khử khuẩn sàn, kính, lavabo nhà tắm.', ARRAY['Máy lạnh', 'Lưới lọc', 'Nhà tắm']::text[], 340000, 135, 'Tiết kiệm 60.000đ', 82),
  (gen_random_uuid(), 'combo-kitchen-bathroom', 'CLEANING'::"ServiceDomain", 'Combo bếp + nhà tắm', 'Hai chỗ khó dọn nhất nhà trong một lần hẹn', 'Tẩy dầu mỡ bếp, máy hút mùi, rồi khử khuẩn sàn, kính, lavabo nhà tắm.', ARRAY['Bếp', 'Máy hút mùi', 'Nhà tắm']::text[], 410000, 165, 'Tiết kiệm 70.000đ', 84),
  (gen_random_uuid(), 'combo-sofa-curtain', 'CLEANING'::"ServiceDomain", 'Combo sofa + rèm thảm', 'Giặt trọn bộ phòng khách trong một lần hẹn', 'Hút bụi sâu, giặt hơi nước sofa, nệm, rèm và thảm.', ARRAY['Sofa', 'Nệm', 'Rèm', 'Thảm']::text[], 590000, 270, 'Tiết kiệm 90.000đ', 86)
) AS v
WHERE EXISTS (SELECT 1 FROM "services")
ON CONFLICT ("code") DO NOTHING;
