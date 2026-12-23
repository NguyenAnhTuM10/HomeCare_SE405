// Kiểm lớp controller/service catalog cho hạng mục sửa của kiểm định (spec resale §6.2).
// So sánh hợp đồng hiện hành của khách và danh mục hạng mục riêng cho KTV.
import { catalogSettings } from '../../../common/bootstrap/catalog-data';
import { CatalogService } from '../service/catalog.service';
import type { CatalogRepository } from '../repository/catalog.repository';
import { CatalogController } from './catalog.controller';

it('giữ phản hồi mặc định và chỉ trả hạng mục thuộc loại máy được yêu cầu', async () => {
  const tap = { code: 'tap', title: 'Vòi nước', minimum: 80_000, maximum: 350_000 };
  const washer = { code: 'washer.hose', title: 'Ống cấp xả', minimum: 100_000, maximum: 300_000 };
  const fridge = { code: 'fridge.fan', title: 'Quạt', minimum: 250_000, maximum: 550_000 };
  const catalog = new CatalogService({
    findSettings: jest
      .fn()
      .mockResolvedValue(Object.entries(catalogSettings).map(([key, value]) => ({ key, value }))),
    findActiveRepairUrgencies: jest.fn().mockResolvedValue([]),
    findActiveRepairRooms: jest.fn().mockResolvedValue([]),
    listRepairItems: jest.fn().mockResolvedValue([fridge, tap, washer]),
  } as unknown as CatalogRepository);
  const controller = new CatalogController(catalog);
  await expect(controller.getRepairOptions({})).resolves.toEqual({
    diagnosticFee: 45_000,
    warrantyRateBp: 800,
    warrantyDays: 14,
    urgencyLevels: [],
    rooms: [],
  });
  await expect(controller.listRepairItems()).resolves.toEqual([tap]);
  await expect(controller.getRepairOptions({ category: 'WASHER' })).resolves.toEqual([washer]);
  await expect(controller.getRepairOptions({ category: 'FRIDGE' })).resolves.toEqual([fridge]);
});
