/**
 * HC-114: bootstrap DB trắng cho production — tạo admin đầu tiên từ biến môi trường và nạp danh mục
 * dịch vụ thật. Không tạo dữ liệu mẫu (khách/thợ/lịch/giao dịch/voucher). Chạy lại không sinh bản ghi trùng.
 */
import * as argon2 from 'argon2';
import type { PrismaClient } from '../../generated/prisma/client';
import {
  addOns,
  catalogSettings,
  checklistTemplates,
  deviceTypes,
  inspectionRepairItems,
  repairRooms,
  repairUrgencies,
  services,
} from './catalog-data';

const DEFAULT_PASSWORDS = new Set(['Homecare@123', 'ChangeMe!2026', 'admin123', 'admin12345']);

export interface BootstrapInput {
  adminEmail: string;
  adminPassword: string;
  adminName: string;
  nodeEnv: string;
}

export interface BootstrapResult {
  adminId: string;
  adminCreated: boolean;
  services: number;
  checklistTemplates: number;
  addOns: number;
  repairUrgencies: number;
  repairRooms: number;
  catalogSettings: number;
  deviceTypes: number;
}

/** Kiểm tra biến môi trường bootstrap; ném lỗi có thông điệp rõ trước khi chạm DB. */
export function resolveBootstrapInput(env: Record<string, string | undefined>): BootstrapInput {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const adminEmail = (env.BOOTSTRAP_ADMIN_EMAIL ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
    throw new Error('BOOTSTRAP_ADMIN_EMAIL must be a valid email address');
  }
  const adminPassword = env.BOOTSTRAP_ADMIN_PASSWORD ?? '';
  const minLength = nodeEnv === 'production' ? 12 : 8;
  if (
    adminPassword.length < minLength ||
    !/[A-Za-z]/.test(adminPassword) ||
    !/\d/.test(adminPassword)
  ) {
    throw new Error(
      `BOOTSTRAP_ADMIN_PASSWORD must be at least ${minLength} characters with letters and digits`,
    );
  }
  if (
    nodeEnv === 'production' &&
    (DEFAULT_PASSWORDS.has(adminPassword) || /change.?me/i.test(adminPassword))
  ) {
    throw new Error('BOOTSTRAP_ADMIN_PASSWORD must not use a default/example secret in production');
  }
  const adminName = (env.BOOTSTRAP_ADMIN_NAME ?? '').trim() || 'Quản trị HomeCare';
  return { adminEmail, adminPassword, adminName: adminName.slice(0, 100), nodeEnv };
}

/**
 * Tạo admin đầu tiên (nếu email chưa tồn tại) và upsert danh mục dịch vụ + bảng tra chu kỳ.
 * Mọi thao tác đều theo khóa duy nhất nên chạy lại nhiều lần không đổi số bản ghi.
 */
export async function bootstrapDatabase(
  prisma: PrismaClient,
  input: BootstrapInput,
): Promise<BootstrapResult> {
  const existing = await prisma.user.findUnique({
    where: { email: input.adminEmail },
    select: { id: true, role: true },
  });
  if (existing && existing.role !== 'ADMIN') {
    throw new Error(
      `BOOTSTRAP_ADMIN_EMAIL ${input.adminEmail} already belongs to a non-admin user`,
    );
  }
  let adminId = existing?.id ?? '';
  const adminCreated = !existing;
  if (!existing) {
    const passwordHash = await argon2.hash(input.adminPassword);
    adminId = await prisma.$transaction(async (tx) => {
      const admin = await tx.user.create({
        data: {
          email: input.adminEmail,
          fullName: input.adminName,
          role: 'ADMIN',
          status: 'ACTIVE',
          passwordHash,
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          action: 'identity.admin_bootstrapped',
          entityType: 'user',
          entityId: admin.id,
          actorRole: 'ADMIN',
          metadata: { email: input.adminEmail, fullName: input.adminName },
        },
      });
      return admin.id;
    });
  }

  const serviceByCode = new Map<string, string>();
  for (const service of services) {
    const row = await prisma.service.upsert({
      where: { code: service.code },
      update: {},
      create: service,
      select: { id: true },
    });
    serviceByCode.set(service.code, row.id);
  }
  for (const template of checklistTemplates) {
    const serviceId = serviceByCode.get(template.serviceCode);
    if (!serviceId)
      throw new Error(`Checklist template service not found: ${template.serviceCode}`);
    await prisma.checklistTemplate.upsert({
      where: { serviceId_version: { serviceId, version: 1 } },
      update: {},
      create: { serviceId, version: 1, items: { create: template.items } },
    });
  }
  for (const addOn of addOns) {
    await prisma.addOn.upsert({ where: { code: addOn.code }, update: {}, create: addOn });
  }
  for (const urgency of repairUrgencies) {
    await prisma.repairUrgency.upsert({
      where: { code: urgency.code },
      update: {},
      create: urgency,
    });
  }
  for (const room of repairRooms) {
    await prisma.repairRoom.upsert({
      where: { label: room.label },
      update: {},
      create: room,
    });
  }
  // Spec resale §6.2: nạp hạng mục ngay cả trên DB production chỉ dùng bootstrap.
  for (const item of inspectionRepairItems) {
    await prisma.repairItem.upsert({ where: { code: item.code }, update: {}, create: item });
  }
  for (const [key, value] of Object.entries(catalogSettings)) {
    await prisma.catalogSetting.upsert({
      where: { key: key as keyof typeof catalogSettings },
      update: {},
      create: { key: key as keyof typeof catalogSettings, value },
    });
  }
  for (const type of deviceTypes) {
    await prisma.deviceType.upsert({ where: { type: type.type }, update: {}, create: type });
  }

  return {
    adminId,
    adminCreated,
    services: services.length,
    checklistTemplates: checklistTemplates.length,
    addOns: addOns.length,
    repairUrgencies: repairUrgencies.length,
    repairRooms: repairRooms.length,
    catalogSettings: Object.keys(catalogSettings).length,
    deviceTypes: deviceTypes.length,
  };
}
