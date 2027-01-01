import { CatalogSettingKey, ServiceDomain } from '../../generated/prisma/client';

/**
 * HC-114: dữ liệu danh mục dịch vụ thật dùng chung cho seed dev và db:bootstrap production.
 * Không chứa tài khoản mẫu, khách, thợ, lịch đặt hay giao dịch.
 */

/** HC-23: chu kỳ bảo trì theo loại thiết bị (ACC-5). */
export const deviceTypes: Array<{
  type: string;
  domain: ServiceDomain;
  cycleDays: number;
  serviceCode: string;
}> = [
  { type: 'Máy lạnh', domain: 'CLEANING', cycleDays: 90, serviceCode: 'cleaning-aircon' },
  { type: 'Tủ lạnh', domain: 'APPLIANCE', cycleDays: 180, serviceCode: 'appliance-fridge' },
  { type: 'Máy giặt', domain: 'APPLIANCE', cycleDays: 180, serviceCode: 'appliance-maintenance' },
  {
    type: 'Máy lọc nước',
    domain: 'APPLIANCE',
    cycleDays: 180,
    serviceCode: 'appliance-maintenance',
  },
  { type: 'Máy hút mùi', domain: 'CLEANING', cycleDays: 180, serviceCode: 'cleaning-kitchen' },
  { type: 'Lò vi sóng', domain: 'APPLIANCE', cycleDays: 365, serviceCode: 'appliance-maintenance' },
  {
    type: 'Nồi cơm điện',
    domain: 'APPLIANCE',
    cycleDays: 365,
    serviceCode: 'appliance-maintenance',
  },
  { type: 'Bếp từ', domain: 'REPAIR', cycleDays: 365, serviceCode: 'repair-general' },
  { type: 'Tivi', domain: 'REPAIR', cycleDays: 365, serviceCode: 'repair-electronics' },
  { type: 'Quạt', domain: 'CLEANING', cycleDays: 365, serviceCode: 'cleaning-aircon' },
];

export const services: Array<{
  code: string;
  domain: ServiceDomain;
  title: string;
  subtitle: string;
  description: string;
  includedAreas: string[];
  basePrice: number;
  durationMin: number;
  responseLabel: string | null;
  demandLabel: string | null;
  sortOrder: number;
}> = [
  {
    code: 'cleaning-aircon',
    domain: 'CLEANING',
    title: 'Vệ sinh máy lạnh',
    subtitle: 'Dàn lạnh, lưới lọc, kiểm tra gas',
    description: 'Làm sạch dàn lạnh, lưới lọc và kiểm tra hoạt động.',
    includedAreas: ['Máy lạnh', 'Dàn lạnh', 'Lưới lọc'],
    basePrice: 180_000,
    durationMin: 60,
    responseLabel: null,
    demandLabel: 'Cao',
    sortOrder: 10,
  },
  {
    code: 'cleaning-kitchen',
    domain: 'CLEANING',
    title: 'Vệ sinh bếp',
    subtitle: 'Bếp gas/từ, máy hút mùi, mặt đá',
    description: 'Bếp gas/từ, máy hút mùi, mặt đá.',
    includedAreas: ['Bếp', 'Máy hút mùi', 'Mặt đá'],
    basePrice: 260_000,
    durationMin: 90,
    responseLabel: null,
    demandLabel: 'Cao',
    sortOrder: 20,
  },
  {
    code: 'cleaning-bathroom',
    domain: 'CLEANING',
    title: 'Vệ sinh nhà tắm',
    subtitle: 'Khử khuẩn, kính, sàn, lavabo',
    description: 'Khử khuẩn, kính, sàn, lavabo.',
    includedAreas: ['Nhà tắm', 'Kính', 'Sàn', 'Lavabo'],
    basePrice: 220_000,
    durationMin: 75,
    responseLabel: null,
    demandLabel: 'Cao',
    sortOrder: 30,
  },
  {
    code: 'cleaning-sofa',
    domain: 'CLEANING',
    title: 'Giặt sofa - nệm',
    subtitle: 'Hút bụi sâu, giặt hơi nước',
    description: 'Hút bụi sâu, giặt hơi nước.',
    includedAreas: ['Phòng khách', 'Sofa', 'Nệm'],
    basePrice: 320_000,
    durationMin: 120,
    responseLabel: null,
    demandLabel: 'Định kỳ',
    sortOrder: 40,
  },
  {
    code: 'cleaning-deep-home',
    domain: 'CLEANING',
    title: 'Tổng vệ sinh căn hộ',
    subtitle: 'Phòng khách, phòng ngủ, bếp, nhà tắm',
    description: 'Phòng khách, phòng ngủ, bếp, nhà tắm.',
    includedAreas: ['Phòng khách', 'Phòng ngủ', 'Bếp', 'Nhà tắm'],
    basePrice: 520_000,
    durationMin: 180,
    responseLabel: null,
    demandLabel: 'Cao',
    sortOrder: 50,
  },
  {
    code: 'cleaning-move-in',
    domain: 'CLEANING',
    title: 'Vệ sinh nhà mới',
    subtitle: 'Bụi xây dựng, sàn, kính, tủ kệ',
    description: 'Bụi xây dựng, sàn, kính, tủ kệ.',
    includedAreas: ['Sàn', 'Kính', 'Tủ kệ', 'Ban công'],
    basePrice: 680_000,
    durationMin: 240,
    responseLabel: null,
    demandLabel: 'Theo yêu cầu',
    sortOrder: 60,
  },
  {
    code: 'cleaning-curtain-carpet',
    domain: 'CLEANING',
    title: 'Giặt rèm - thảm',
    subtitle: 'Hút bụi, khử mùi, giặt hơi nước',
    description: 'Hút bụi, khử mùi, giặt hơi nước.',
    includedAreas: ['Rèm', 'Thảm', 'Khu vực sinh hoạt'],
    basePrice: 360_000,
    durationMin: 150,
    responseLabel: null,
    demandLabel: 'Định kỳ',
    sortOrder: 70,
  },
  {
    code: 'cleaning-balcony-glass',
    domain: 'CLEANING',
    title: 'Vệ sinh kính - ban công',
    subtitle: 'Kính cửa, lan can, sàn ban công',
    description: 'Kính cửa, lan can, sàn ban công.',
    includedAreas: ['Kính cửa', 'Lan can', 'Ban công'],
    basePrice: 240_000,
    durationMin: 90,
    responseLabel: null,
    demandLabel: 'Theo mùa',
    sortOrder: 80,
  },
  // Combo: một thợ làm hết trong một lần hẹn, rẻ hơn đặt lẻ. App gom các mã `combo-` lên đầu nhóm Vệ sinh.
  {
    code: 'combo-aircon-bathroom',
    domain: 'CLEANING',
    title: 'Combo máy lạnh + nhà tắm',
    subtitle: 'Vệ sinh máy lạnh và nhà tắm trong một lần hẹn',
    description: 'Làm sạch dàn lạnh, lưới lọc, rồi khử khuẩn sàn, kính, lavabo nhà tắm.',
    includedAreas: ['Máy lạnh', 'Lưới lọc', 'Nhà tắm'],
    basePrice: 340_000,
    durationMin: 135,
    responseLabel: null,
    demandLabel: 'Tiết kiệm 60.000đ',
    sortOrder: 82,
  },
  {
    code: 'combo-kitchen-bathroom',
    domain: 'CLEANING',
    title: 'Combo bếp + nhà tắm',
    subtitle: 'Hai chỗ khó dọn nhất nhà trong một lần hẹn',
    description: 'Tẩy dầu mỡ bếp, máy hút mùi, rồi khử khuẩn sàn, kính, lavabo nhà tắm.',
    includedAreas: ['Bếp', 'Máy hút mùi', 'Nhà tắm'],
    basePrice: 410_000,
    durationMin: 165,
    responseLabel: null,
    demandLabel: 'Tiết kiệm 70.000đ',
    sortOrder: 84,
  },
  {
    code: 'combo-sofa-curtain',
    domain: 'CLEANING',
    title: 'Combo sofa + rèm thảm',
    subtitle: 'Giặt trọn bộ phòng khách trong một lần hẹn',
    description: 'Hút bụi sâu, giặt hơi nước sofa, nệm, rèm và thảm.',
    includedAreas: ['Sofa', 'Nệm', 'Rèm', 'Thảm'],
    basePrice: 590_000,
    durationMin: 270,
    responseLabel: null,
    demandLabel: 'Tiết kiệm 90.000đ',
    sortOrder: 86,
  },
  {
    code: 'repair-electric',
    domain: 'REPAIR',
    title: 'Sửa chữa điện',
    subtitle: 'Ổ cắm, aptomat, đèn, chập điện',
    description: 'Ổ cắm, aptomat, đèn, chập điện.',
    includedAreas: [],
    basePrice: 220_000,
    durationMin: 90,
    responseLabel: '30 phút',
    demandLabel: 'Nhanh',
    sortOrder: 90,
  },
  {
    code: 'repair-water',
    domain: 'REPAIR',
    title: 'Sửa chữa nước',
    subtitle: 'Rò rỉ, nghẹt lavabo, bơm nước',
    description: 'Rò rỉ, nghẹt lavabo, bơm nước.',
    includedAreas: [],
    basePrice: 240_000,
    durationMin: 90,
    responseLabel: '35 phút',
    demandLabel: 'Nhanh',
    sortOrder: 100,
  },
  {
    code: 'repair-electronics',
    domain: 'REPAIR',
    title: 'Điện tử gia dụng',
    subtitle: 'TV, loa, lò vi sóng, bếp điện',
    description: 'TV, loa, lò vi sóng, bếp điện.',
    includedAreas: [],
    basePrice: 280_000,
    durationMin: 90,
    responseLabel: '45 phút',
    demandLabel: 'Kỹ thuật',
    sortOrder: 110,
  },
  {
    code: 'repair-general',
    domain: 'REPAIR',
    title: 'Bảo trì tổng hợp',
    subtitle: 'Bản lề, khóa cửa, kệ, thiết bị nhỏ',
    description: 'Bản lề, khóa cửa, kệ, thiết bị nhỏ.',
    includedAreas: [],
    basePrice: 190_000,
    durationMin: 75,
    responseLabel: '40 phút',
    demandLabel: 'Định kỳ',
    sortOrder: 120,
  },
  {
    code: 'repair-aircon',
    domain: 'REPAIR',
    title: 'Sửa máy lạnh',
    subtitle: 'Không lạnh, rò nước, lỗi remote, vệ sinh dàn nóng',
    description: 'Không lạnh, rò nước, lỗi remote, vệ sinh dàn nóng.',
    includedAreas: [],
    basePrice: 260_000,
    durationMin: 120,
    responseLabel: '45 phút',
    demandLabel: 'Cao',
    sortOrder: 130,
  },
  {
    code: 'repair-washer',
    domain: 'REPAIR',
    title: 'Sửa máy giặt',
    subtitle: 'Không vắt, không xả nước, rung lắc, báo lỗi',
    description: 'Không vắt, không xả nước, rung lắc, báo lỗi.',
    includedAreas: [],
    basePrice: 250_000,
    durationMin: 120,
    responseLabel: '50 phút',
    demandLabel: 'Cao',
    sortOrder: 140,
  },
  {
    code: 'repair-lock-door',
    domain: 'REPAIR',
    title: 'Sửa khóa cửa',
    subtitle: 'Khóa kẹt, bản lề xệ, tay nắm, khóa thông minh',
    description: 'Khóa kẹt, bản lề xệ, tay nắm, khóa thông minh.',
    includedAreas: [],
    basePrice: 210_000,
    durationMin: 75,
    responseLabel: '35 phút',
    demandLabel: 'Nhanh',
    sortOrder: 150,
  },
  {
    code: 'repair-internet-camera',
    domain: 'REPAIR',
    title: 'Internet & camera',
    subtitle: 'Mất mạng, camera offline, đầu ghi, dây tín hiệu',
    description: 'Mất mạng, camera offline, đầu ghi, dây tín hiệu.',
    includedAreas: [],
    basePrice: 230_000,
    durationMin: 90,
    responseLabel: '40 phút',
    demandLabel: 'Nhanh',
    sortOrder: 160,
  },
  {
    code: 'appliance-fridge',
    domain: 'APPLIANCE',
    title: 'Bảo trì tủ lạnh',
    subtitle: 'Vệ sinh ron cửa, đo nhiệt độ và kiểm tra block',
    description: 'Vệ sinh ron cửa, đo nhiệt độ và kiểm tra block.',
    includedAreas: [],
    basePrice: 220_000,
    durationMin: 75,
    responseLabel: null,
    demandLabel: 'Định kỳ',
    sortOrder: 170,
  },
  {
    code: 'appliance-maintenance',
    domain: 'APPLIANCE',
    title: 'Bảo trì thiết bị',
    subtitle: 'Kiểm tra tổng quát, vệ sinh nhẹ, khuyến nghị bảo trì',
    description: 'Kiểm tra, vệ sinh nhẹ và đánh giá tình trạng thiết bị gia dụng.',
    includedAreas: [],
    basePrice: 220_000,
    durationMin: 75,
    responseLabel: null,
    demandLabel: 'Định kỳ',
    sortOrder: 180,
  },
  // Spec resale §6.1, §6.4: dịch vụ nội bộ, giá và thời lượng lấy từ catalog.
  {
    code: 'inspection-washer',
    domain: 'INSPECTION',
    title: 'Kiểm định máy giặt',
    subtitle: '',
    description: 'Kiểm định tình trạng máy giặt trước khi đăng bán.',
    includedAreas: [],
    basePrice: 150_000,
    durationMin: 120,
    responseLabel: null,
    demandLabel: null,
    sortOrder: 190,
  },
  {
    code: 'inspection-fridge',
    domain: 'INSPECTION',
    title: 'Kiểm định tủ lạnh',
    subtitle: '',
    description: 'Kiểm định tình trạng tủ lạnh trước khi đăng bán.',
    includedAreas: [],
    basePrice: 150_000,
    durationMin: 120,
    responseLabel: null,
    demandLabel: null,
    sortOrder: 200,
  },
  {
    code: 'inspection-aircon',
    domain: 'INSPECTION',
    title: 'Kiểm định máy lạnh',
    subtitle: '',
    description: 'Kiểm định tình trạng máy lạnh trước khi đăng bán.',
    includedAreas: [],
    basePrice: 150_000,
    durationMin: 120,
    responseLabel: null,
    demandLabel: null,
    sortOrder: 210,
  },
];

// Spec resale §6.1: hai mẫu cùng kiểm nhận dạng, an toàn điện, ngoại quan và giấy tờ.
const commonInspectionChecks: [string, string][] = [
  ['identity.serial', 'Đọc được số serial trên nhãn máy'],
  ['identity.model', 'Hãng và model trên nhãn khớp hồ sơ'],
  ['safety.leakage-current', 'Vỏ máy không rò điện'],
  ['safety.power-cord', 'Dây nguồn và phích cắm nguyên vẹn'],
];
const closingInspectionChecks: [string, string][] = [
  ['condition.body', 'Vỏ máy không móp, nứt, xước rõ'],
  ['condition.rust', 'Không rỉ sét'],
  ['condition.replaced-parts', 'Chưa thay bộ phận nào'],
  ['papers.warranty', 'Phiếu bảo hành khớp model và serial'],
  ['papers.invoice', 'Hóa đơn khớp model và serial'],
];

// Spec resale §6.1: mục giấy tờ là tùy chọn; nhãn theo hướng tốt để OK luôn có cùng nghĩa.
function inspectionChecklist(applianceChecks: [string, string][]) {
  return [...commonInspectionChecks, ...applianceChecks, ...closingInspectionChecks].map(
    ([code, label], index) => ({
      code,
      label,
      required: !code.startsWith('papers.'),
      sortOrder: (index + 1) * 10,
    }),
  );
}

// HC-121: nội dung phiên bản đầu tiên; thay đổi nghiệp vụ cần một phiên bản mới.
export const checklistTemplates = [
  {
    serviceCode: 'cleaning-deep-home',
    items: [
      { code: 'floors', label: 'Hút bụi và lau sàn', required: true, sortOrder: 10 },
      { code: 'surfaces', label: 'Lau bụi trên các bề mặt', required: true, sortOrder: 20 },
      { code: 'kitchen', label: 'Vệ sinh bếp và bồn rửa', required: true, sortOrder: 30 },
      { code: 'bathroom', label: 'Cọ rửa và khử khuẩn nhà tắm', required: true, sortOrder: 40 },
      { code: 'windows', label: 'Lau kính cửa sổ trong tầm với', required: false, sortOrder: 50 },
    ],
  },
  {
    serviceCode: 'repair-aircon',
    items: [
      { code: 'diagnosis', label: 'Kiểm tra tình trạng máy lạnh', required: true, sortOrder: 10 },
      { code: 'filter', label: 'Vệ sinh lưới lọc bụi', required: true, sortOrder: 20 },
      { code: 'drain', label: 'Kiểm tra đường thoát nước', required: true, sortOrder: 30 },
      { code: 'cooling', label: 'Chạy thử và kiểm tra độ lạnh', required: true, sortOrder: 40 },
      { code: 'guidance', label: 'Hướng dẫn bảo dưỡng định kỳ', required: false, sortOrder: 50 },
    ],
  },
  {
    serviceCode: 'repair-water',
    items: [
      {
        code: 'leak-source',
        label: 'Xác định vị trí rò rỉ hoặc tắc nghẽn',
        required: true,
        sortOrder: 10,
      },
      { code: 'connection', label: 'Kiểm tra van và các mối nối', required: true, sortOrder: 20 },
      {
        code: 'flow-test',
        label: 'Mở nước kiểm tra lưu lượng và rò rỉ',
        required: true,
        sortOrder: 30,
      },
      { code: 'cleanup', label: 'Dọn sạch khu vực sửa chữa', required: true, sortOrder: 40 },
      {
        code: 'guidance',
        label: 'Hướng dẫn cách khóa nước khi có sự cố',
        required: false,
        sortOrder: 50,
      },
    ],
  },
  // Spec resale §6.1: mỗi loại máy có các phép thử vận hành riêng.
  {
    serviceCode: 'inspection-washer',
    items: inspectionChecklist([
      ['safety.water-leak', 'Không rò nước khi chạy'],
      ['operation.fill', 'Cấp nước đúng mức'],
      ['operation.wash', 'Lồng giặt quay đều'],
      ['operation.spin', 'Vắt đủ tốc độ, không rung lắc bất thường'],
      ['operation.drain', 'Xả hết nước'],
    ]),
  },
  {
    serviceCode: 'inspection-fridge',
    items: inspectionChecklist([
      ['safety.gas-leak', 'Không có dấu hiệu rò gas'],
      ['operation.cooler', 'Ngăn mát đủ lạnh'],
      ['operation.freezer', 'Ngăn đá đông đá'],
      ['operation.compressor', 'Máy nén chạy êm, đóng ngắt bình thường'],
      ['operation.door-seal', 'Ron cửa kín'],
    ]),
  },
  {
    serviceCode: 'inspection-aircon',
    items: (
      [
        ...commonInspectionChecks,
        ...closingInspectionChecks.slice(0, 2),
        ['safety.refrigerant-leak', 'Không có dấu hiệu rò môi chất lạnh'],
        ['operation.cooling', 'Đo được độ lạnh và máy làm lạnh đạt yêu cầu'],
        ['operation.compressor', 'Máy nén chạy êm, đóng ngắt bình thường'],
        ['operation.fans', 'Quạt dàn nóng và dàn lạnh chạy ổn định'],
        ['operation.drain', 'Nước ngưng thoát hết, không chảy ngược'],
        ['operation.controls', 'Điều khiển và cảm biến nhiệt độ hoạt động'],
      ] as [string, string][]
    ).map(([code, label], index) => ({ code, label, required: true, sortOrder: (index + 1) * 10 })),
  },
];

// Dữ liệu catalog (HC-17, PR #37): giá trị lấy đúng từ bản mock của frontend để app mới hiển thị y như prototype.
export const addOns = [
  { code: 'photo-report', label: 'Báo cáo ảnh trước/sau', price: 20_000 },
  { code: 'warranty-14d', label: 'Bảo hành mở rộng 14 ngày', price: 45_000 },
  { code: 'priority', label: 'Ưu tiên kỹ thuật viên gần nhất', price: 30_000 },
];

// Phụ phí khẩn cấp và ETA khớp mock (0 / 65.000 / 140.000đ).
export const repairUrgencies = [
  { code: 'normal', label: 'Tiêu chuẩn', fee: 0, etaLabel: 'Trong ngày', sortOrder: 10 },
  { code: 'priority', label: 'Ưu tiên', fee: 65_000, etaLabel: '2 giờ', sortOrder: 20 },
  { code: 'emergency', label: 'Khẩn cấp', fee: 140_000, etaLabel: '60 phút', sortOrder: 30 },
];

export const repairRooms = [
  'Phòng khách',
  'Bếp',
  'Nhà tắm',
  'Phòng ngủ',
  'Ban công',
  'Sân thượng',
].map((label, i) => ({ label, sortOrder: (i + 1) * 10 }));

// Khớp mock: phí sàn F 15.000đ, phí kiểm tra 45.000đ (không còn dùng từ khi giá sửa cố định), bảo hành 8% trong 14 ngày (spec mục 10 chỉ là mặc định đề xuất).
// Rates in basis points (800 = 8%), amounts in VND.
export const catalogSettings: Record<CatalogSettingKey, number> = {
  PLATFORM_FEE: 15_000,
  REPAIR_DIAGNOSTIC_FEE: 45_000,
  REPAIR_WARRANTY_RATE_BP: 800,
  REPAIR_WARRANTY_DAYS: 14,
  // HC-57: luồng nghiệp vụ mục 10 dùng mặc định c = 20% cho thu nhập KTV.
  COMMISSION_RATE_BP: 2_000,
  // Spec resale §6.4: phí do catalog cấu hình, chỉ cộng sau khi đạt.
  RESALE_LISTING_FEE: 10_000,
};
// Spec resale §6.2, kế hoạch Đ2: dùng chung khung giá cho bootstrap và seed.
export const inspectionRepairItems = [
  { code: 'washer.power-cord', title: 'Dây nguồn', minimum: 100_000, maximum: 250_000 },
  { code: 'washer.hose', title: 'Ống cấp xả', minimum: 100_000, maximum: 300_000 },
  { code: 'washer.drain-pump', title: 'Bơm xả', minimum: 200_000, maximum: 450_000 },
  { code: 'washer.door-gasket', title: 'Ron cửa', minimum: 250_000, maximum: 600_000 },
  { code: 'fridge.power-cord', title: 'Dây nguồn', minimum: 100_000, maximum: 250_000 },
  { code: 'fridge.sensor', title: 'Cảm biến', minimum: 200_000, maximum: 450_000 },
  { code: 'fridge.fan', title: 'Quạt', minimum: 250_000, maximum: 550_000 },
  { code: 'fridge.door-gasket', title: 'Ron cửa', minimum: 200_000, maximum: 500_000 },
];
