/**
 * Development / staging seed — ported from legacy/backend/src/store.js.
 * Idempotent: safe to run repeatedly (`pnpm db:seed`). NEVER run against production.
 *
 * Test accounts come from backend/.env (see .env.example):
 *   SEED_PASSWORD          password for every seed account (required)
 *   SEED_ADMIN_EMAIL       ADMIN      (default admin@homecare.test)
 *   SEED_CUSTOMER_EMAIL    CUSTOMER   (default khang.nguyen@example.com)
 *   SEED_CUSTOMER_2_EMAIL  CUSTOMER   (default linh.tran@example.com)
 *   TECH-088, TECH-018, TECH-027, TECH-041   TECHNICIAN (log in with the code)
 * Re-running the seed resets these accounts' name, phone and password.
 * All personal data here is fictional (0900 000 xxx phones, reserved domains).
 * HC-121: also seeds version 1 checklist templates for three sample services.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';
import { CatalogSettingKey, PrismaClient, ServiceDomain } from '../src/generated/prisma/client';
import { computeDeviceHealth } from '../src/modules/profile/domain/device-health';

// NODE_ENV covers the app processes; DEPLOY_ENV covers the migrator container on a server, which
// runs without NODE_ENV (infra/docker-compose.prod.yml).
if (process.env.NODE_ENV === 'production' || process.env.DEPLOY_ENV === 'production') {
  throw new Error('Refusing to seed a production database');
}

const SEED_PASSWORD = process.env.SEED_PASSWORD ?? '';
if (SEED_PASSWORD.length < 8 || !/[A-Za-z]/.test(SEED_PASSWORD) || !/\d/.test(SEED_PASSWORD)) {
  throw new Error(
    'SEED_PASSWORD must be set in backend/.env (min 8 chars, letters and digits). See .env.example.',
  );
}

const seedEmail = (name: string, fallback: string) =>
  (process.env[name] || fallback).trim().toLowerCase();

const ADMIN_EMAIL = seedEmail('SEED_ADMIN_EMAIL', 'admin@homecare.test');
const CUSTOMER_EMAIL = seedEmail('SEED_CUSTOMER_EMAIL', 'khang.nguyen@example.com');
const CUSTOMER_2_EMAIL = seedEmail('SEED_CUSTOMER_2_EMAIL', 'linh.tran@example.com');

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});

const daysFromNow = (days: number) => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
};

const now = new Date();

/** Ngày UTC cách hôm nay `days` ngày (âm = quá khứ), giữ nguyên giờ hiện tại. */
const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

// Bộ sinh số giả ngẫu nhiên có hạt: chạy seed lại cho cùng dữ liệu, dễ so sánh khi demo.
function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

// HC-23: chu kỳ bảo trì theo loại thiết bị (ACC-5). `serviceCode` là mã catalog dùng cho gợi ý HC-43.
const deviceTypes: Array<{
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

// HC-41: tâm các quận/huyện để rải lịch sử đặt lịch giả lập khắp TP.HCM.
const hcmcDistricts: Array<{ name: string; lat: number; lng: number; favorite: string }> = [
  { name: 'Quận 1', lat: 10.7769, lng: 106.7009, favorite: 'cleaning-deep-home' },
  { name: 'Quận 3', lat: 10.784, lng: 106.684, favorite: 'cleaning-aircon' },
  { name: 'Quận 4', lat: 10.757, lng: 106.705, favorite: 'repair-water' },
  { name: 'Quận 5', lat: 10.754, lng: 106.663, favorite: 'cleaning-kitchen' },
  { name: 'Quận 6', lat: 10.746, lng: 106.635, favorite: 'repair-electric' },
  { name: 'Quận 7', lat: 10.734, lng: 106.721, favorite: 'cleaning-aircon' },
  { name: 'Quận 8', lat: 10.74, lng: 106.66, favorite: 'appliance-fridge' },
  { name: 'Quận 10', lat: 10.772, lng: 106.668, favorite: 'cleaning-bathroom' },
  { name: 'Quận 11', lat: 10.763, lng: 106.65, favorite: 'repair-washer' },
  { name: 'Quận 12', lat: 10.867, lng: 106.641, favorite: 'cleaning-sofa' },
  { name: 'Bình Thạnh', lat: 10.81, lng: 106.709, favorite: 'cleaning-aircon' },
  { name: 'Phú Nhuận', lat: 10.799, lng: 106.68, favorite: 'cleaning-deep-home' },
  { name: 'Tân Bình', lat: 10.801, lng: 106.652, favorite: 'appliance-maintenance' },
  { name: 'Tân Phú', lat: 10.79, lng: 106.628, favorite: 'repair-aircon' },
  { name: 'Gò Vấp', lat: 10.838, lng: 106.665, favorite: 'cleaning-aircon' },
  { name: 'Bình Tân', lat: 10.765, lng: 106.603, favorite: 'repair-water' },
  { name: 'TP Thủ Đức', lat: 10.85, lng: 106.76, favorite: 'cleaning-deep-home' },
  { name: 'Nhà Bè', lat: 10.695, lng: 106.735, favorite: 'cleaning-sofa' },
  { name: 'Hóc Môn', lat: 10.886, lng: 106.594, favorite: 'repair-general' },
  { name: 'Bình Chánh', lat: 10.687, lng: 106.594, favorite: 'cleaning-bathroom' },
  { name: 'Củ Chi', lat: 10.973, lng: 106.493, favorite: 'repair-electric' },
  { name: 'Cần Giờ', lat: 10.508, lng: 106.863, favorite: 'cleaning-balcony-glass' },
];

const fakeStreets = [
  'Nguyễn Trãi',
  'Lê Lợi',
  'Trần Hưng Đạo',
  'Điện Biên Phủ',
  'Võ Văn Tần',
  'Nguyễn Thị Minh Khai',
  'Cách Mạng Tháng 8',
  'Phan Xích Long',
  'Nguyễn Văn Linh',
];

const services: Array<{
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
];

// HC-121: nội dung phiên bản đầu tiên; thay đổi nghiệp vụ cần một phiên bản mới.
const checklistTemplates = [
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
];

// Dữ liệu catalog (HC-17, PR #37): giá trị lấy đúng từ bản mock của frontend để app mới hiển thị y như prototype.
const addOns = [
  { code: 'photo-report', label: 'Báo cáo ảnh trước/sau', price: 20_000 },
  { code: 'warranty-14d', label: 'Bảo hành mở rộng 14 ngày', price: 45_000 },
  { code: 'priority', label: 'Ưu tiên kỹ thuật viên gần nhất', price: 30_000 },
];

// Phụ phí khẩn cấp và ETA khớp mock (0 / 65.000 / 140.000đ).
const repairUrgencies = [
  { code: 'normal', label: 'Tiêu chuẩn', fee: 0, etaLabel: 'Trong ngày', sortOrder: 10 },
  { code: 'priority', label: 'Ưu tiên', fee: 65_000, etaLabel: '2 giờ', sortOrder: 20 },
  { code: 'emergency', label: 'Khẩn cấp', fee: 140_000, etaLabel: '60 phút', sortOrder: 30 },
];

const repairRooms = ['Phòng khách', 'Bếp', 'Nhà tắm', 'Phòng ngủ', 'Ban công', 'Sân thượng'].map(
  (label, i) => ({ label, sortOrder: (i + 1) * 10 }),
);

// Khớp mock: phí sàn F 15.000đ, phí kiểm tra 45.000đ, bảo hành 8% trong 14 ngày (spec mục 10 chỉ là mặc định đề xuất).
// Rates in basis points (800 = 8%), amounts in VND.
const catalogSettings: Record<CatalogSettingKey, number> = {
  PLATFORM_FEE: 15_000,
  REPAIR_DIAGNOSTIC_FEE: 45_000,
  REPAIR_WARRANTY_RATE_BP: 800,
  REPAIR_WARRANTY_DAYS: 14,
  // HC-57: luồng nghiệp vụ mục 10 dùng mặc định c = 20% cho thu nhập KTV.
  COMMISSION_RATE_BP: 2_000,
};

const technicians: Array<{
  code: string;
  fullName: string;
  email: string;
  phone: string;
  skills: ServiceDomain[];
  serviceAreas: string[];
  experienceYears: number;
  rating: number;
  completedJobs: number;
}> = [
  {
    code: 'TECH-088',
    fullName: 'Phạm Quốc Việt',
    email: 'viet.technician@homecare.test',
    phone: '0900000201',
    skills: ['CLEANING', 'REPAIR', 'APPLIANCE'],
    serviceAreas: ['Quận 4', 'Quận 7', 'TP Thủ Đức'],
    experienceYears: 5,
    rating: 4.9,
    completedJobs: 1284,
  },
  {
    code: 'TECH-018',
    fullName: 'Trần Minh Khôi',
    email: 'khoi.technician@homecare.test',
    phone: '0900000202',
    skills: ['CLEANING', 'APPLIANCE'],
    serviceAreas: ['Quận 7', 'Nhà Bè'],
    experienceYears: 3,
    rating: 4.9,
    completedJobs: 218,
  },
  {
    code: 'TECH-027',
    fullName: 'Lê Hoàng An',
    email: 'an.technician@homecare.test',
    phone: '0900000203',
    skills: ['REPAIR'],
    serviceAreas: ['Quận 1', 'Quận 3', 'Quận 10'],
    experienceYears: 4,
    rating: 4.8,
    completedJobs: 184,
  },
  {
    code: 'TECH-041',
    fullName: 'Phạm Gia Hân',
    email: 'han.technician@homecare.test',
    phone: '0900000204',
    skills: ['APPLIANCE', 'REPAIR'],
    serviceAreas: ['Quận 3', 'Phú Nhuận'],
    experienceYears: 2,
    rating: 4.7,
    completedJobs: 156,
  },
];

async function main(): Promise<void> {
  for (const item of [
    { code: 'tap', title: 'Thay vòi nước', minimum: 80000, maximum: 350000 },
    { code: 'socket', title: 'Thay ổ cắm', minimum: 50000, maximum: 200000 },
    { code: 'leak', title: 'Xử lý rò rỉ đường ống', minimum: 100000, maximum: 600000 },
  ])
    await prisma.repairItem.upsert({ where: { code: item.code }, create: item, update: item });
  const passwordHash = await argon2.hash(SEED_PASSWORD, { type: argon2.argon2id });

  // ---- identity ----
  const admin = { phone: '0900000001', fullName: 'HomeCare Admin', passwordHash };
  await prisma.user.upsert({
    where: { email: ADMIN_EMAIL },
    update: admin,
    create: { ...admin, email: ADMIN_EMAIL, role: 'ADMIN' },
  });

  const khangData = { phone: '0900000101', fullName: 'Nguyễn Minh Khang', passwordHash };
  const khang = await prisma.user.upsert({
    where: { email: CUSTOMER_EMAIL },
    update: khangData,
    create: { ...khangData, email: CUSTOMER_EMAIL },
  });
  const linhData = { phone: '0900000102', fullName: 'Trần Hà Linh', passwordHash };
  const linh = await prisma.user.upsert({
    where: { email: CUSTOMER_2_EMAIL },
    update: linhData,
    create: { ...linhData, email: CUSTOMER_2_EMAIL },
  });

  const technicianIds = new Map<string, string>();
  for (const t of technicians) {
    const user = await prisma.user.upsert({
      where: { technicianCode: t.code },
      update: { email: t.email, phone: t.phone, fullName: t.fullName, passwordHash },
      create: {
        email: t.email,
        phone: t.phone,
        fullName: t.fullName,
        role: 'TECHNICIAN',
        technicianCode: t.code,
        passwordHash,
      },
    });
    await prisma.technicianProfile.upsert({
      where: { userId: user.id },
      update: {},
      create: {
        userId: user.id,
        skills: t.skills,
        serviceAreas: t.serviceAreas,
        experienceYears: t.experienceYears,
        rating: t.rating,
        completedJobs: t.completedJobs,
      },
    });
    technicianIds.set(t.code, user.id);
  }

  // ---- catalog ----
  // Mọi bản ghi catalog dùng upsert theo khóa duy nhất (code/label/key): chạy `db:seed` nhiều lần không tạo trùng
  // và vẫn cập nhật giá trị mới (seed idempotent).
  const serviceByCode = new Map<
    string,
    { id: string; basePrice: number; durationMin: number; domain: ServiceDomain }
  >();
  for (const s of services) {
    const row = await prisma.service.upsert({ where: { code: s.code }, update: s, create: s });
    serviceByCode.set(s.code, row);
  }
  // Tạo mẫu và các mục cùng lúc; chạy lại không đổi nội dung phiên bản có thể đã được dùng.
  for (const { serviceCode, items } of checklistTemplates) {
    const serviceId = serviceByCode.get(serviceCode)!.id;
    const version = 1;
    await prisma.checklistTemplate.upsert({
      where: { serviceId_version: { serviceId, version } },
      update: {},
      create: { serviceId, version, items: { create: items } },
    });
  }
  for (const a of addOns) {
    await prisma.addOn.upsert({ where: { code: a.code }, update: a, create: a });
  }
  for (const u of repairUrgencies) {
    await prisma.repairUrgency.upsert({ where: { code: u.code }, update: u, create: u });
  }
  for (const r of repairRooms) {
    await prisma.repairRoom.upsert({ where: { label: r.label }, update: r, create: r });
  }
  for (const [key, value] of Object.entries(catalogSettings) as Array<
    [CatalogSettingKey, number]
  >) {
    await prisma.catalogSetting.upsert({
      where: { key },
      update: { value },
      create: { key, value },
    });
  }
  // Voucher dùng `update: {}` để chạy lại seed không reset `usedCount` đã tăng trong lúc dev.
  await prisma.voucher.upsert({
    where: { code: 'HOMECARE10' },
    update: {},
    create: {
      code: 'HOMECARE10',
      discountType: 'FIXED',
      value: 30_000,
      minOrder: 150_000,
      startsAt: new Date('2026-01-01T00:00:00Z'),
      endsAt: new Date('2027-12-31T23:59:59Z'),
      usageLimit: 1000,
    },
  });

  // ---- profile (dev data is recreated on every run) ----
  for (const t of deviceTypes) {
    await prisma.deviceType.upsert({ where: { type: t.type }, update: t, create: t });
  }
  // Xoá theo thứ tự con -> cha để không vướng khóa ngoại; dữ liệu giả lập chỉ của hai khách seed.
  for (const user of [khang, linh]) {
    await prisma.reminderHistory.deleteMany({ where: { userId: user.id } });
    await prisma.deviceMaintenance.deleteMany({ where: { userId: user.id } });
    await prisma.maintenanceReminder.deleteMany({ where: { userId: user.id } });
    await prisma.device.deleteMany({ where: { userId: user.id } });
    await prisma.address.deleteMany({ where: { userId: user.id } });
  }

  const khangHome = await prisma.address.create({
    data: {
      userId: khang.id,
      label: 'Nhà',
      line1: '12 Nguyễn Văn Linh',
      district: 'Quận 7',
      city: 'TP.HCM',
      lat: 10.7296,
      lng: 106.7215,
    },
  });
  const linhHome = await prisma.address.create({
    data: {
      userId: linh.id,
      label: 'Nhà',
      line1: '45 Lê Văn Sỹ',
      district: 'Quận 3',
      city: 'TP.HCM',
      lat: 10.7866,
      lng: 106.683,
    },
  });
  await prisma.customerProfile.upsert({
    where: { userId: khang.id },
    update: { defaultAddressId: khangHome.id },
    create: { userId: khang.id, defaultAddressId: khangHome.id },
  });
  await prisma.customerProfile.upsert({
    where: { userId: linh.id },
    update: { defaultAddressId: linhHome.id },
    create: { userId: linh.id, defaultAddressId: linhHome.id },
  });

  const cycleByType = new Map(deviceTypes.map((type) => [type.type, type.cycleDays]));
  const createSeedDevice = async (input: {
    userId: string;
    name: string;
    type: string;
    brand: string;
    room: string;
    lastServiceDaysAgo: number;
    warrantyDays: number | null;
  }) => {
    const cycleDays = cycleByType.get(input.type) ?? 180;
    const lastServicedAt = daysAgo(input.lastServiceDaysAgo);
    // Thiết bị được thêm trước lần bảo trì gần nhất 30 ngày để `createdAt` không nằm sau `lastServicedAt`.
    const createdAt = daysAgo(input.lastServiceDaysAgo + 30);
    const health = computeDeviceHealth({ lastServicedAt, createdAt, cycleDays, now });
    const device = await prisma.device.create({
      data: {
        userId: input.userId,
        name: input.name,
        type: input.type,
        brand: input.brand,
        room: input.room,
        healthScore: health.score,
        lastServicedAt,
        warrantyUntil: input.warrantyDays === null ? null : daysFromNow(input.warrantyDays),
        createdAt,
      },
    });
    await prisma.deviceMaintenance.create({
      data: {
        deviceId: device.id,
        userId: input.userId,
        performedAt: lastServicedAt,
        note: 'Bảo trì gần nhất (dữ liệu seed)',
      },
    });
    return device;
  };

  const aircon = await createSeedDevice({
    userId: khang.id,
    name: 'Máy lạnh phòng khách',
    type: 'Máy lạnh',
    brand: 'Daikin',
    room: 'Phòng khách',
    lastServiceDaysAgo: 15,
    warrantyDays: 120,
  });
  const washer = await createSeedDevice({
    userId: khang.id,
    name: 'Máy giặt LG',
    type: 'Máy giặt',
    brand: 'LG',
    room: 'Ban công',
    lastServiceDaysAgo: 105,
    warrantyDays: null,
  });
  const fridge = await createSeedDevice({
    userId: khang.id,
    name: 'Tủ lạnh Samsung',
    type: 'Tủ lạnh',
    brand: 'Samsung',
    room: 'Bếp',
    lastServiceDaysAgo: 183,
    warrantyDays: null,
  });
  await createSeedDevice({
    userId: khang.id,
    name: 'Máy hút mùi bếp',
    type: 'Máy hút mùi',
    brand: 'Hafele',
    room: 'Bếp',
    lastServiceDaysAgo: 200,
    warrantyDays: null,
  });
  const linhAircon = await createSeedDevice({
    userId: linh.id,
    name: 'Máy lạnh phòng ngủ',
    type: 'Máy lạnh',
    brand: 'Panasonic',
    room: 'Phòng ngủ',
    lastServiceDaysAgo: 64,
    warrantyDays: 300,
  });
  const linhFridge = await createSeedDevice({
    userId: linh.id,
    name: 'Tủ lạnh Panasonic',
    type: 'Tủ lạnh',
    brand: 'Panasonic',
    room: 'Bếp',
    lastServiceDaysAgo: 170,
    warrantyDays: null,
  });
  const linhWater = await createSeedDevice({
    userId: linh.id,
    name: 'Máy lọc nước Karofi',
    type: 'Máy lọc nước',
    brand: 'Karofi',
    room: 'Bếp',
    lastServiceDaysAgo: 62,
    warrantyDays: 200,
  });

  await prisma.maintenanceReminder.createMany({
    data: [
      {
        userId: khang.id,
        deviceId: aircon.id,
        title: 'Vệ sinh lưới lọc máy lạnh',
        type: 'Vệ sinh định kỳ',
        domain: 'CLEANING',
        dueDate: daysFromNow(3),
        note: 'Đã hơn 90 ngày từ lần vệ sinh gần nhất.',
      },
      {
        userId: khang.id,
        deviceId: washer.id,
        title: 'Kiểm tra ống xả máy giặt',
        type: 'Kiểm tra kỹ thuật',
        domain: 'REPAIR',
        dueDate: daysFromNow(1),
        note: 'Ống xả có dấu hiệu thoát nước chậm.',
      },
      {
        // Nhắc đã xong nhưng hạn ở quá khứ: API phải trả isOverdue=false (bug mock 22/11).
        userId: khang.id,
        deviceId: fridge.id,
        title: 'Bảo trì tủ lạnh định kỳ',
        type: 'Bảo trì',
        domain: 'APPLIANCE',
        dueDate: daysFromNow(-190),
        status: 'DONE',
        completedAt: daysAgo(183),
        note: 'Đã bảo trì xong; lịch sử vẫn giữ để tra cứu.',
      },
      {
        userId: linh.id,
        deviceId: linhAircon.id,
        title: 'Đặt lịch vệ sinh máy lạnh phòng ngủ',
        type: 'Vệ sinh định kỳ',
        domain: 'CLEANING',
        dueDate: daysFromNow(5),
        note: 'Hiệu suất lạnh giảm trong tuần gần đây.',
      },
      {
        userId: linh.id,
        deviceId: linhFridge.id,
        title: 'Kiểm tra nhiệt độ tủ lạnh',
        type: 'Bảo trì',
        domain: 'APPLIANCE',
        dueDate: daysFromNow(12),
        note: 'Tủ lạnh chạy lâu hơn bình thường.',
      },
      {
        userId: linh.id,
        deviceId: linhWater.id,
        title: 'Thay lõi lọc nước định kỳ',
        type: 'Bảo trì',
        domain: 'APPLIANCE',
        dueDate: daysFromNow(8),
        note: 'Chu kỳ thay lõi sắp đến hạn.',
      },
    ],
  });

  // ---- HC-41: lịch sử đặt lịch giả lập khắp TP.HCM ----
  // Dữ liệu GIẢ LẬP phục vụ gợi ý theo khu vực và bản đồ nhiệt; mỗi dòng ghi rõ trong `note`.
  // Xoá theo tiền tố mã trước khi tạo lại để seed vẫn idempotent.
  await prisma.booking.deleteMany({ where: { code: { startsWith: 'HC-SEED-' } } });
  const rng = createRng(20_261_213);
  const serviceCodes = [...serviceByCode.keys()];
  const fakeBookings: Array<{
    code: string;
    customerId: string;
    technicianId: string;
    serviceId: string;
    addressSnapshot: { label: string; line1: string; ward: string; district: string; city: string };
    lat: number;
    lng: number;
    scheduledStart: Date;
    scheduledEnd: Date;
    status: 'COMPLETED';
    paymentStatus: 'PAID';
    paymentMethod: 'CASH';
    subtotal: number;
    platformFee: number;
    total: number;
    note: string;
    createdAt: Date;
  }> = [];

  let fakeIndex = 0;
  for (const district of hcmcDistricts) {
    // Mỗi quận 7–14 lịch sử; ưu tiên dịch vụ đặc trưng của quận để bản đồ nhiệt có ý nghĩa.
    const count = 7 + Math.floor(rng() * 8);
    for (let i = 0; i < count; i += 1) {
      const code =
        rng() < 0.62 ? district.favorite : serviceCodes[Math.floor(rng() * serviceCodes.length)]!;
      const service = serviceByCode.get(code)!;
      const technician = technicians.find((tech) => tech.serviceAreas.includes(district.name));
      const customer = rng() < 0.6 ? khang : linh;
      const start = new Date(now);
      start.setUTCDate(start.getUTCDate() - (1 + Math.floor(rng() * 89)));
      start.setUTCHours(8 + Math.floor(rng() * 10), rng() < 0.5 ? 0 : 30, 0, 0);
      const end = new Date(start.getTime() + service.durationMin * 60_000);
      const street = fakeStreets[Math.floor(rng() * fakeStreets.length)]!;
      fakeIndex += 1;
      fakeBookings.push({
        code: `HC-SEED-${String(fakeIndex).padStart(4, '0')}`,
        customerId: customer.id,
        technicianId: technicianIds.get(technician?.code ?? 'TECH-088')!,
        serviceId: service.id,
        addressSnapshot: {
          label: 'Nhà mẫu',
          line1: `${1 + Math.floor(rng() * 220)} ${street}`,
          ward: `Phường ${1 + Math.floor(rng() * 15)}`,
          district: district.name,
          city: 'TP.HCM',
        },
        lat: Math.round((district.lat + (rng() - 0.5) * 0.024) * 100_000) / 100_000,
        lng: Math.round((district.lng + (rng() - 0.5) * 0.024) * 100_000) / 100_000,
        scheduledStart: start,
        scheduledEnd: end,
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        paymentMethod: 'CASH',
        subtotal: service.basePrice,
        platformFee: 15_000,
        total: service.basePrice + 15_000,
        note: 'Dữ liệu giả lập HC-41 — lịch sử đặt lịch khắp TP.HCM',
        createdAt: new Date(start.getTime() - 24 * 60 * 60 * 1000),
      });
    }
  }
  await prisma.booking.createMany({ data: fakeBookings });

  console.warn(
    `Seed complete. Accounts: ${ADMIN_EMAIL}, ${CUSTOMER_EMAIL}, ${CUSTOMER_2_EMAIL}, ` +
      `${technicians.map((t) => t.code).join(', ')} (password: SEED_PASSWORD in backend/.env)`,
  );
  console.warn(
    `HC-41: ${fakeBookings.length} lịch sử đặt lịch GIẢ LẬP trên ${hcmcDistricts.length} quận/huyện TP.HCM ` +
      '(mã HC-SEED-*, note ghi rõ nguồn). Không dùng làm số liệu thật khi bảo vệ.',
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
