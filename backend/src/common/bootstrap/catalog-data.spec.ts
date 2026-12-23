// Unit test dữ liệu bootstrap catalog, dùng chung với seed.
// Spec resale §6.1: cả hai mẫu kiểm định phải sẵn sàng khi tạo lịch.
import { checklistTemplates } from './catalog-data';

describe('inspection checklist templates', () => {
  // Tiền tố phân nhóm kiểm tra; giấy tờ là nhóm duy nhất có thể bỏ qua.
  it.each(['inspection-washer', 'inspection-fridge'])('validates %s', (serviceCode) => {
    const template = checklistTemplates.find((entry) => entry.serviceCode === serviceCode);
    expect(template).toBeDefined();
    const items = template!.items;
    expect(items.length).toBeGreaterThan(0);
    expect(
      items.every(({ code }) =>
        /^(identity|safety|operation|condition|papers)\.[a-z-]+$/.test(code),
      ),
    ).toBe(true);
    expect(items.every(({ code, required }) => required === !code.startsWith('papers.'))).toBe(
      true,
    );
  });
});
