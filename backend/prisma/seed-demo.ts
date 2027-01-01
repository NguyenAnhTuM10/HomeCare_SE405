/**
 * Dữ liệu trình bày: mỗi chặng của một lịch có sẵn một đơn, để demo thẳng chặng cần xem mà không phải chờ
 * tới giờ hẹn. Chạy sau `pnpm db:seed` bằng `pnpm db:demo`; chỉ dùng ở máy phát triển hoặc staging.
 *
 * Chạy lại nhiều lần được: chặng nào còn đơn mẫu đúng trạng thái thì chỉ dời giờ về hiện tại, chặng nào đã
 * dùng hết (đơn đi tiếp sang trạng thái khác) thì tạo đơn mới. Không đụng tới đơn thật.
 * Kèm vài bài Cộng đồng để tab này không trống; chỉ tạo khi chưa có bài mẫu nào.
 * Chỉ dựng trạng thái ban đầu; từ đó trở đi mọi bước đi qua API và luật thật.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { assertSampleDataAllowed } from '../src/common/config/deploy-env';
import { PrismaClient, type BookingStatus } from '../src/generated/prisma/client';
import { seedMarket } from './seed-market';

assertSampleDataAllowed(process.env);

const CUSTOMER_EMAIL = (process.env.SEED_CUSTOMER_EMAIL || 'khang.nguyen@example.com')
  .trim()
  .toLowerCase();
const CUSTOMER_2_EMAIL = (process.env.SEED_CUSTOMER_2_EMAIL || 'linh.tran@example.com')
  .trim()
  .toLowerCase();
const MINUTE = 60_000;

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const path: BookingStatus[] = [
  'PENDING_DISPATCH',
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'IN_PROGRESS',
  'WORK_DONE',
];

interface Stage {
  status: BookingStatus;
  label: string;
  /** Mỗi chặng một KTV riêng, vì một KTV không nhận hai lịch trùng giờ. */
  technicianCode: string;
  serviceCode: string;
  /** Giờ hẹn so với hiện tại, tính bằng phút. */
  startsIn: number;
  deviceName?: string;
}

const stages: Stage[] = [
  {
    status: 'ASSIGNED',
    label: 'Thợ đã nhận, bấm "Đang di chuyển" được ngay',
    technicianCode: 'TECH-088',
    // Ca ngắn và xong trước 2 tiếng: khách đặt sớm nhất là sau 2 tiếng, nên TECH-088 còn rảnh để nhận ngay đơn đó.
    serviceCode: 'cleaning-bathroom',
    startsIn: 30,
  },
  {
    status: 'EN_ROUTE',
    label: 'Thợ đang trên đường',
    technicianCode: 'TECH-018',
    serviceCode: 'cleaning-aircon',
    startsIn: 30,
  },
  {
    status: 'IN_PROGRESS',
    label: 'Thợ đang làm, còn chụp ảnh và báo xong',
    technicianCode: 'TECH-027',
    serviceCode: 'cleaning-sofa',
    startsIn: -30,
  },
  {
    status: 'WORK_DONE',
    label: 'Làm xong, khách chọn cách trả tiền',
    technicianCode: 'TECH-041',
    serviceCode: 'cleaning-kitchen',
    startsIn: -240,
    // Trả tiền xong thì máy này được ghi một lần bảo trì và điểm sức khỏe tăng.
    deviceName: 'Máy hút mùi bếp',
  },
];

async function main() {
  const customer = await prisma.user.findUnique({
    where: { email: CUSTOMER_EMAIL },
    select: { id: true, customerProfile: { select: { defaultAddressId: true } } },
  });
  const address = await prisma.address.findFirst({
    where: customer?.customerProfile?.defaultAddressId
      ? { id: customer.customerProfile.defaultAddressId }
      : { userId: customer?.id ?? '' },
  });
  if (!customer || !address) throw new Error('Chưa có khách mẫu. Hãy chạy `pnpm db:seed` trước.');

  const fee = await prisma.catalogSetting.findUnique({ where: { key: 'PLATFORM_FEE' } });
  const platformFee = fee?.value ?? 15_000;
  const stamp = Date.now().toString(36).toUpperCase();

  for (const [index, stage] of stages.entries()) {
    const service = await prisma.service.findUniqueOrThrow({ where: { code: stage.serviceCode } });
    const technician = await prisma.user.findFirstOrThrow({
      where: { technicianCode: stage.technicianCode },
      select: { id: true },
    });
    const scheduledStart = new Date(Date.now() + stage.startsIn * MINUTE);
    const schedule = {
      scheduledStart,
      scheduledEnd: new Date(scheduledStart.getTime() + service.durationMin * MINUTE),
    };
    const existing = await prisma.booking.findFirst({
      where: {
        code: { startsWith: 'HC-DEMO-' },
        status: stage.status,
        customerId: customer.id,
        technicianId: technician.id,
      },
      select: { id: true, code: true },
    });
    if (existing) {
      await prisma.booking.update({ where: { id: existing.id }, data: schedule });
      console.warn(`${existing.code} · ${stage.technicianCode} · ${stage.label} (dời giờ)`);
      continue;
    }

    const template = await prisma.checklistTemplate.findFirst({
      where: { serviceId: service.id },
      orderBy: { version: 'desc' },
      select: { id: true },
    });
    const device = stage.deviceName
      ? await prisma.device.findFirst({
          where: { userId: customer.id, name: stage.deviceName },
          select: { id: true },
        })
      : null;
    const passed = path.slice(0, path.indexOf(stage.status) + 1);
    const booking = await prisma.booking.create({
      data: {
        code: `HC-DEMO-${index + 1}${stamp}`,
        customerId: customer.id,
        technicianId: technician.id,
        serviceId: service.id,
        checklistTemplateId: template?.id,
        deviceId: device?.id,
        addressSnapshot: {
          label: address.label,
          line1: address.line1,
          ward: address.ward,
          district: address.district,
          city: address.city,
        },
        lat: address.lat,
        lng: address.lng,
        ...schedule,
        status: stage.status,
        subtotal: service.basePrice,
        platformFee,
        total: service.basePrice + platformFee,
        note: 'Đơn mẫu để trình bày',
        version: passed.length - 1,
        statusHistory: {
          create: passed.map((to, step) => ({
            from: step ? passed[step - 1] : null,
            to,
            actorId: step === 0 ? customer.id : technician.id,
            actorRole: step === 0 ? ('CUSTOMER' as const) : ('TECHNICIAN' as const),
            // Các bước cách nhau 10 phút và đều nằm trong quá khứ, để dòng thời gian đọc được.
            createdAt: new Date(Date.now() - (passed.length - step) * 10 * MINUTE),
          })),
        },
      },
      select: { code: true },
    });
    console.warn(`${booking.code} · ${stage.technicianCode} · ${stage.label}`);
  }
  // Hồ sơ thợ mới tạo mặc định tắt nhận việc, mà điều phối chỉ mời thợ đang bật: không bật sẵn thì đơn khách vừa
  // đặt đứng mãi ở "Đang điều phối".
  await prisma.technicianProfile.updateMany({
    where: { user: { technicianCode: { in: stages.map((stage) => stage.technicianCode) } } },
    data: { isOnline: true },
  });
  await seedCommunity();
  await seedMarket(prisma, CUSTOMER_EMAIL, CUSTOMER_2_EMAIL);
}

type DemoAuthor = 'khang' | 'linh' | 'TECH-088' | 'TECH-041';
const demoPosts: Array<{
  author: DemoAuthor;
  topic: 'TIP' | 'QUESTION' | 'BEFORE_AFTER';
  serviceDomain?: 'CLEANING' | 'REPAIR' | 'APPLIANCE';
  hoursAgo: number;
  body: string;
  likes: DemoAuthor[];
  comments: Array<{ author: DemoAuthor; body: string }>;
}> = [
  {
    author: 'TECH-041',
    topic: 'TIP',
    serviceDomain: 'CLEANING',
    hoursAgo: 2,
    body: 'Lưới lọc máy hút mùi nên ngâm nước ấm pha baking soda 15 phút mỗi tháng. Dầu mỡ bám lâu làm máy kêu to và hút yếu hẳn.',
    likes: ['khang', 'linh', 'TECH-088'],
    comments: [{ author: 'linh', body: 'Mình làm thử, máy êm hơn thật. Cảm ơn bạn!' }],
  },
  {
    author: 'khang',
    topic: 'QUESTION',
    serviceDomain: 'APPLIANCE',
    hoursAgo: 6,
    body: 'Tủ lạnh nhà mình ngăn mát không lạnh nhưng ngăn đá vẫn đông bình thường. Có ai gặp chưa, có phải thay block không?',
    likes: ['linh'],
    comments: [
      {
        author: 'TECH-088',
        body: 'Thường do quạt gió hoặc bộ xả đá, ít khi hỏng block. Bạn thử rút điện 6 tiếng cho tan đá, nếu lạnh lại thì đúng là do xả đá.',
      },
      { author: 'khang', body: 'Đúng thật, rút điện một đêm thì lạnh lại. Cảm ơn anh.' },
    ],
  },
  {
    author: 'linh',
    topic: 'BEFORE_AFTER',
    serviceDomain: 'CLEANING',
    hoursAgo: 26,
    body: 'Sofa nỉ dính cà phê gần một năm, tưởng phải bỏ. Đặt vệ sinh xong gần như không còn vết, mùi cũng hết.',
    likes: ['khang', 'TECH-041'],
    comments: [],
  },
  {
    author: 'TECH-088',
    topic: 'TIP',
    serviceDomain: 'REPAIR',
    hoursAgo: 50,
    body: 'Aptomat nhảy liên tục thì đừng cố gạt lại nhiều lần. Rút hết thiết bị, gạt lên, rồi cắm lại từng cái để biết cái nào gây chập.',
    likes: ['khang'],
    comments: [{ author: 'khang', body: 'Mẹo hay, lưu lại đã.' }],
  },
];

async function seedCommunity() {
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { email: CUSTOMER_EMAIL },
        { email: CUSTOMER_2_EMAIL },
        { technicianCode: { in: ['TECH-088', 'TECH-041'] } },
      ],
    },
    select: { id: true, email: true, technicianCode: true, role: true },
  });
  const find = (author: DemoAuthor) => {
    const user = users.find((row) =>
      author === 'khang'
        ? row.email === CUSTOMER_EMAIL
        : author === 'linh'
          ? row.email === CUSTOMER_2_EMAIL
          : row.technicianCode === author,
    );
    if (!user) throw new Error(`Chưa có tài khoản mẫu ${author}. Hãy chạy \`pnpm db:seed\` trước.`);
    return user;
  };
  if (await prisma.communityPost.findFirst({ where: { body: demoPosts[0]!.body } })) return;

  for (const post of demoPosts) {
    const author = find(post.author);
    const createdAt = new Date(Date.now() - post.hoursAgo * 60 * MINUTE);
    await prisma.communityPost.create({
      data: {
        authorId: author.id,
        authorRole: author.role,
        topic: post.topic,
        serviceDomain: post.serviceDomain,
        body: post.body,
        createdAt,
        publishedAt: createdAt,
        likes: { create: post.likes.map((name) => ({ userId: find(name).id })) },
        comments: {
          create: post.comments.map((comment, index) => ({
            authorId: find(comment.author).id,
            authorRole: find(comment.author).role,
            body: comment.body,
            createdAt: new Date(createdAt.getTime() + (index + 1) * 20 * MINUTE),
          })),
        },
      },
    });
  }
  console.warn(`Cộng đồng: ${demoPosts.length} bài mẫu`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
