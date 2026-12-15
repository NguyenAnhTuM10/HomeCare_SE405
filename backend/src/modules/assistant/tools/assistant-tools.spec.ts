import type { BookingListItem, QuoteResponse, ServiceView } from '@homecare/shared';
import type { BookingQueryService } from '../../booking';
import type { CatalogService } from '../../catalog';
import { GetMyBookingsTool } from './get-my-bookings.tool';
import { GetQuoteTool } from './get-quote.tool';
import { GetServiceOptionsTool } from './get-service-options.tool';
import { SearchServicesTool } from './search-services.tool';

const UUID = '0197f2a0-5b1e-7c3a-9d4f-1a2b3c4d5e6f';

describe('search_services', () => {
  const service: ServiceView = {
    id: 's1',
    code: 'CLEAN-1',
    domain: 'CLEANING',
    title: 'Dọn nhà',
    subtitle: '2 giờ',
    description: 'mô tả dài không cần gửi cho model',
    includedAreas: ['Bếp'],
    basePrice: 200_000,
    durationMin: 120,
    responseLabel: null,
    demandLabel: 'Cao',
  };
  const catalog = { listServices: jest.fn().mockResolvedValue([service]) };
  const tool = new SearchServicesTool(catalog as unknown as CatalogService);

  it('lists the services and shows the same short items to the model and in the card', async () => {
    const output = await tool.execute({ userId: 'u1' }, { domain: 'CLEANING' });

    const items = [
      {
        id: 's1',
        domain: 'CLEANING',
        title: 'Dọn nhà',
        subtitle: '2 giờ',
        basePrice: 200_000,
        durationMin: 120,
        responseLabel: null,
      },
    ];
    expect(catalog.listServices).toHaveBeenCalledWith('CLEANING');
    expect(output).toEqual({ result: { services: items }, card: { type: 'SERVICES', items } });
  });

  it('accepts no argument at all and rejects an unknown group or field', () => {
    expect(tool.argsSchema.safeParse({}).success).toBe(true);
    expect(tool.argsSchema.safeParse({ domain: 'GARDEN' }).success).toBe(false);
    expect(tool.argsSchema.safeParse({ limit: 5 }).success).toBe(false);
  });
});

describe('get_service_options', () => {
  it('combines booking and repair options, with no card', async () => {
    const catalog = {
      getBookingOptions: jest.fn().mockResolvedValue({
        platformFee: 20_000,
        addOns: [{ id: 'a1', code: 'X', label: 'Giặt rèm', price: 50_000 }],
        vouchers: [
          {
            code: 'HELLO',
            discountType: 'PERCENT',
            value: 10,
            maxDiscount: 30_000,
            minOrder: 0,
            endsAt: '2026-12-31T00:00:00.000Z',
          },
        ],
      }),
      getRepairOptions: jest.fn().mockResolvedValue({
        diagnosticFee: 100_000,
        warrantyRateBp: 800,
        warrantyDays: 30,
        urgencyLevels: [{ id: 'u1', code: 'NOW', label: 'Gấp', fee: 50_000, etaLabel: '30 phút' }],
        rooms: ['Bếp'],
      }),
    };

    const output = await new GetServiceOptionsTool(catalog as unknown as CatalogService).execute({
      userId: 'u1',
    });

    expect(catalog.getBookingOptions).toHaveBeenCalledWith(undefined, 'u1');

    expect(output.card).toBeUndefined();
    expect(output.result).toEqual({
      platformFee: 20_000,
      addOns: [{ id: 'a1', label: 'Giặt rèm', price: 50_000 }],
      vouchers: [expect.objectContaining({ code: 'HELLO' })],
      repair: {
        diagnosticFee: 100_000,
        warrantyDays: 30,
        urgencyLevels: [{ id: 'u1', label: 'Gấp', fee: 50_000, etaLabel: '30 phút' }],
      },
    });
  });
});

describe('get_quote', () => {
  const quote: QuoteResponse = {
    serviceId: 's1',
    domain: 'CLEANING',
    serviceAmount: 200_000,
    platformFee: 20_000,
    discount: 0,
    total: 220_000,
    voucherCode: null,
    lines: [{ kind: 'SERVICE', label: 'Dọn nhà', amount: 200_000 }],
    note: null,
  };
  const catalog = {
    quote: jest.fn().mockResolvedValue({
      ...quote,
      booking: {
        service: { id: 's1', title: 'Dọn nhà', domain: 'CLEANING' },
        durationMin: 120,
        addOns: [],
      },
    }),
  };
  const tool = new GetQuoteTool(catalog as unknown as CatalogService);

  it('quotes with the catalog formula and leaves the booking snapshot out of both the result and the card', async () => {
    const output = await tool.execute({ userId: 'u1' }, { serviceId: UUID, addOnIds: [] });

    expect(catalog.quote).toHaveBeenCalledWith(
      { serviceId: UUID, addOnIds: [] },
      undefined,
      undefined,
      'u1',
    );
    expect(output.result).toEqual({ serviceTitle: 'Dọn nhà', ...quote });
    expect(output.card).toEqual({ type: 'QUOTE', serviceTitle: 'Dọn nhà', quote });
  });

  it('has no way to set an amount, and checks ids and the voucher code', () => {
    expect(tool.argsSchema.parse({ serviceId: UUID })).toEqual({ serviceId: UUID, addOnIds: [] });
    expect(tool.argsSchema.safeParse({ serviceId: UUID, total: 1 }).success).toBe(false);
    expect(tool.argsSchema.safeParse({ serviceId: 'not-a-uuid' }).success).toBe(false);
    expect(tool.argsSchema.safeParse({ serviceId: UUID, voucherCode: '  ' }).success).toBe(false);
  });
});

describe('get_my_bookings', () => {
  const item: BookingListItem = {
    id: 'b1',
    code: 'HC-1',
    status: 'ASSIGNED',
    paymentStatus: 'UNPAID',
    service: { id: 's1', title: 'Dọn nhà', domain: 'CLEANING' },
    scheduledStart: '2026-12-12T02:00:00.000Z',
    scheduledEnd: '2026-12-12T04:00:00.000Z',
    total: 220_000,
    createdAt: '2026-12-11T01:00:00.000Z',
    address: { label: 'Nhà', line1: '1 Đường Test' },
  };
  const bookings = { listOwned: jest.fn().mockResolvedValue({ items: [item], nextCursor: null }) };
  const tool = new GetMyBookingsTool(bookings as unknown as BookingQueryService);

  it('reads the bookings of the customer in the context, never of one named by the model', async () => {
    await tool.execute({ userId: 'token-user' }, tool.argsSchema.parse({}));

    expect(bookings.listOwned).toHaveBeenCalledWith('token-user', { tab: 'upcoming', limit: 5 });
    expect(tool.argsSchema.safeParse({ userId: 'someone-else' }).success).toBe(false);
    expect(tool.argsSchema.safeParse({ customerId: 'someone-else' }).success).toBe(false);
  });

  it('keeps the address out of what the model receives, and in the card for the customer', async () => {
    const output = await tool.execute({ userId: 'u1' }, { tab: 'done', limit: 3 });

    const { address: _address, ...withoutAddress } = item;
    expect(output.result).toEqual({ bookings: [withoutAddress] });
    expect(output.card).toEqual({ type: 'BOOKINGS', items: [item] });
  });

  it('allows 1 to 10 bookings and a known tab', () => {
    expect(tool.argsSchema.safeParse({ limit: 10 }).success).toBe(true);
    expect(tool.argsSchema.safeParse({ limit: 11 }).success).toBe(false);
    expect(tool.argsSchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(tool.argsSchema.safeParse({ tab: 'all' }).success).toBe(false);
  });
});
