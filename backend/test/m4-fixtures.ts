/** API và cổng Chợ giả cho e2e M4. */
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { Server } from 'node:http';
import type { MarketItemCard } from '@homecare/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { StorageService } from '../src/infra/storage';
import { MarketItemService } from '../src/modules/market';
import { memoryStorage } from './resale-fixtures';

type Catalog = Map<string, { owner?: string; rate?: number; unavailable?: boolean }>;

export async function startM4Api(objects: Map<string, Buffer>, catalog: Catalog = new Map()) {
  const storage = {
    ...memoryStorage(objects),
    putFile: async (key: string, _type: string, path: string) => {
      objects.set(key, await readFile(path));
    },
    remove: async (key: string) => {
      objects.delete(key);
    },
    stream: async (key: string, range?: string) => {
      const content = objects.get(key)!;
      const match = range?.match(/^bytes=(\d+)-(\d+)$/);
      return Readable.from(
        match ? content.subarray(Number(match[1]), Number(match[2]) + 1) : content,
      );
    },
  };
  const market: MarketItemService = {
    cards: async (refs, viewerId) =>
      refs.map((ref): MarketItemCard => {
        const item = catalog.get(ref.id);
        const available = item && !item.unavailable;
        return {
          ref,
          isMine: Boolean(item?.owner && item.owner === viewerId),
          soldCount: 0,
          availability: available ? 'AVAILABLE' : 'UNAVAILABLE',
          title: available ? 'Món kiểm thử' : null,
          category: available ? 'DECOR' : null,
          price: available ? 100_011 : null,
          priceMax: available ? 100_011 : null,
          photoPath: null,
          badge: available ? 'NEW' : null,
          seller: null,
          district: null,
          commissionPercent: available ? (item.rate ?? 8) : null,
        };
      }),
    owned: async (refs, viewerId) =>
      (await market.cards(refs, viewerId)).map((card) => ({
        card,
        ownerId: catalog.get(card.ref.id)?.owner ?? null,
        commissionCuts: [],
      })),
  };
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(StorageService)
    .useValue(storage)
    .overrideProvider(MarketItemService)
    .useValue(market)
    .compile();
  const app = module.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app);
  await app.init();
  return { app, http: app.getHttpServer() as Server, prisma: app.get(PrismaService), storage };
}
