/**
 * Fixture tầng e2e dùng chung cho năm suite đồ cũ.
 * Dựng API, worker, catalog kiểm định, tài khoản và kho ảnh giả để từng suite chuẩn bị dữ liệu riêng.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { UserRole } from '@homecare/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import {
  catalogSettings,
  checklistTemplates,
  services,
} from '../src/common/bootstrap/catalog-data';
import { OutboxRelay } from '../src/common/outbox/outbox.relay';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { WorkerHost } from '../src/infra/queue';
import { StorageService } from '../src/infra/storage';
import { TokenService } from '../src/modules/identity';
import { NotificationDispatcher } from '../src/modules/notifications/processor/notification.dispatcher';
import { WorkerModule } from '../src/worker.module';

export interface Actor {
  id: string;
  name: string;
  token: string;
}

/** Kho ảnh giả trên Map; test vẫn được bọc jest.fn hoặc ghi đè từng hàm. */
export function memoryStorage(
  objects: Map<string, Buffer>,
): Pick<StorageService, 'head' | 'read' | 'signUpload' | 'assertUploadSignature' | 'putOnce'> {
  return {
    head: async (key) => {
      const bytes = objects.get(key);
      return bytes ? { size: bytes.length, contentType: 'image/jpeg' } : null;
    },
    read: async (key) => {
      const bytes = objects.get(key);
      if (!bytes) throw new Error('Thiếu ảnh fixture');
      return bytes;
    },
    // §6.1: ảnh trước/sau đi qua HTTP thật; fixture thay phần ký URL của kho ảnh.
    signUpload: () => 'a'.repeat(64),
    assertUploadSignature: () => undefined,
    putOnce: async (key, _type, bytes) => {
      if (objects.has(key)) throw new Error('Trùng khóa ảnh');
      objects.set(key, bytes);
    },
  };
}

/** listen: mở cổng thật cho socket.io; mặc định chỉ app.init(). */
export async function startApi(
  storage: object,
  options?: { listen?: boolean },
): Promise<{
  app: NestExpressApplication;
  http: Server;
  prisma: PrismaService;
  url: string | null;
}> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(StorageService)
    .useValue(storage)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app);
  if (options?.listen) await app.listen(0, '127.0.0.1');
  else await app.init();
  return {
    app,
    http: app.getHttpServer() as Server,
    prisma: app.get(PrismaService),
    url: options?.listen ? await app.getUrl() : null,
  };
}

/** WorkerModule thật, thay WorkerHost, tắt relay và dispatcher định kỳ. */
export async function startWorker(): Promise<TestingModule> {
  const worker = await Test.createTestingModule({ imports: [WorkerModule] })
    .overrideProvider(WorkerHost)
    .useValue({})
    .compile();
  worker.useLogger(false);
  await worker.init();
  // Tắt relay định kỳ: test tự quyết lúc nào giao và giao mấy lần.
  worker.get(OutboxRelay).onApplicationShutdown();
  worker.get(NotificationDispatcher).onApplicationShutdown();
  return worker;
}

/** Cấu hình giá, dịch vụ INSPECTION và phiên bản 1 của checklist. Trả id theo mã dịch vụ. */
export async function seedInspectionCatalog(
  prisma: PrismaService,
): Promise<Record<string, { serviceId: string; templateId: string }>> {
  // Catalog của fixture có đủ cấu hình định giá và phiên bản checklist, kể cả DB chưa seed.
  for (const key of Object.keys(catalogSettings) as (keyof typeof catalogSettings)[]) {
    const value = catalogSettings[key];
    await prisma.catalogSetting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }
  const catalog: Record<string, { serviceId: string; templateId: string }> = {};
  for (const { code, ...data } of services.filter(({ domain }) => domain === 'INSPECTION')) {
    const template = checklistTemplates.find(({ serviceCode }) => serviceCode === code);
    if (!template) throw new Error(`Thiếu mẫu phiếu kiểm định cho fixture: ${code}`);
    const service = await prisma.service.upsert({
      where: { code },
      create: { code, ...data },
      update: { ...data, isActive: true },
    });
    const { id: templateId } = await prisma.checklistTemplate.upsert({
      where: { serviceId_version: { serviceId: service.id, version: 1 } },
      create: { serviceId: service.id, version: 1, items: { create: template.items } },
      update: {},
    });
    catalog[code] = { serviceId: service.id, templateId };
  }
  return catalog;
}

export async function createActor(
  app: NestExpressApplication,
  role: UserRole,
  options?: {
    name?: string;
    phone?: string | null;
    skills?: ('INSPECTION' | 'REPAIR')[];
    area?: string;
    online?: boolean;
  },
): Promise<Actor> {
  const { name = 'Người dùng kiểm thử đồ cũ', phone, skills = [], area, online } = options ?? {};
  const { id } = await app.get(PrismaService).user.create({
    data: {
      email: `resale-${randomUUID()}@example.com`,
      fullName: name,
      passwordHash: 'not-used',
      role,
      ...(phone !== undefined ? { phone } : {}),
      ...(role === 'TECHNICIAN'
        ? {
            technicianCode: `TECH-${randomUUID()}`,
            technicianProfile: {
              create: {
                skills,
                serviceAreas: area === undefined ? [] : [area],
                ...(online !== undefined ? { isOnline: online } : {}),
              },
            },
          }
        : {}),
    },
  });
  const token = await app.get(TokenService).signAccessToken({ id, role }, randomUUID());
  return { id, name, token };
}
