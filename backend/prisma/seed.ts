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
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';
import { CatalogSettingKey, PrismaClient, ServiceDomain } from '../src/generated/prisma/client';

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
  }

  // ---- catalog ----
  // Mọi bản ghi catalog dùng upsert theo khóa duy nhất (code/label/key): chạy `db:seed` nhiều lần không tạo trùng
  // và vẫn cập nhật giá trị mới (seed idempotent).
  for (const s of services) {
    await prisma.service.upsert({ where: { code: s.code }, update: s, create: s });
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
  for (const user of [khang, linh]) {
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

  const aircon = await prisma.device.create({
    data: {
      userId: khang.id,
      name: 'Máy lạnh phòng khách',
      type: 'Máy lạnh',
      brand: 'Daikin',
      room: 'Phòng khách',
      healthScore: 92,
    },
  });
  const washer = await prisma.device.create({
    data: {
      userId: khang.id,
      name: 'Máy giặt LG',
      type: 'Máy giặt',
      brand: 'LG',
      room: 'Ban công',
      healthScore: 68,
    },
  });
  await prisma.device.create({
    data: {
      userId: khang.id,
      name: 'Tủ lạnh Samsung',
      type: 'Tủ lạnh',
      brand: 'Samsung',
      room: 'Bếp',
      healthScore: 44,
    },
  });
  const linhAircon = await prisma.device.create({
    data: {
      userId: linh.id,
      name: 'Máy lạnh phòng ngủ',
      type: 'Máy lạnh',
      brand: 'Panasonic',
      room: 'Phòng ngủ',
      healthScore: 61,
    },
  });

  await prisma.maintenanceReminder.createMany({
    data: [
      {
        userId: khang.id,
        deviceId: aircon.id,
        title: 'Vệ sinh lưới lọc máy lạnh',
        domain: 'CLEANING',
        dueDate: daysFromNow(3),
        note: 'Đã hơn 90 ngày từ lần vệ sinh gần nhất.',
      },
      {
        userId: khang.id,
        deviceId: washer.id,
        title: 'Kiểm tra ống xả máy giặt',
        domain: 'REPAIR',
        dueDate: daysFromNow(1),
        note: 'Ống xả có dấu hiệu thoát nước chậm.',
      },
      {
        userId: linh.id,
        deviceId: linhAircon.id,
        title: 'Đặt lịch vệ sinh máy lạnh phòng ngủ',
        domain: 'CLEANING',
        dueDate: daysFromNow(5),
        note: 'Hiệu suất lạnh giảm trong tuần gần đây.',
      },
    ],
  });

  console.warn(
    `Seed complete. Accounts: ${ADMIN_EMAIL}, ${CUSTOMER_EMAIL}, ${CUSTOMER_2_EMAIL}, ` +
      `${technicians.map((t) => t.code).join(', ')} (password: SEED_PASSWORD in backend/.env)`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
