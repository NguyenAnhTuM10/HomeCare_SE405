import type { AddressView, QuoteResponse, TechnicianAvailability } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import type { CatalogService } from '../../catalog';
import type { OwnedAddressSnapshot, ProfileService } from '../../profile';
import type { TechnicianAvailabilityService } from '../../technician';
import { CreateBookingDraftTool } from './create-booking-draft.tool';
import { GetAvailabilityTool } from './get-availability.tool';
import { GetMyAddressesTool } from './get-my-addresses.tool';

const SERVICE_ID = '0197f2a0-5b1e-7c3a-9d4f-1a2b3c4d5e6f';
const ADDRESS_ID = '0197f2a0-5b1e-7c3a-9d4f-1a2b3c4d5e70';
const START = '2026-12-19T09:00:00+07:00';

const home: OwnedAddressSnapshot = {
  id: ADDRESS_ID,
  label: 'Nhà',
  line1: '12 Nguyễn Văn Linh',
  ward: 'Tân Phong',
  district: 'Quận 7',
  city: 'TP HCM',
  lat: 10.73,
  lng: 106.72,
};

const slot: TechnicianAvailability = {
  serviceId: SERVICE_ID,
  area: '12 Nguyễn Văn Linh, Tân Phong, Quận 7, TP HCM',
  time: '2026-12-19T02:00:00.000Z',
  scheduledStart: '2026-12-19T02:00:00.000Z',
  scheduledEnd: '2026-12-19T04:00:00.000Z',
  capacity: 2,
  available: true,
};

const quote: QuoteResponse = {
  serviceId: SERVICE_ID,
  lines: [],
  serviceAmount: 300_000,
  platformFee: 20_000,
  discount: 0,
  total: 320_000,
  voucherCode: null,
} as unknown as QuoteResponse;

describe('get_my_addresses', () => {
  it('gives the model the label, district and default flag only, never the street or coordinates', async () => {
    const view: AddressView = { ...home, isDefault: true, createdAt: '2026-12-01T00:00:00.000Z' };
    const profile = { listAddresses: jest.fn().mockResolvedValue([view]) };
    const tool = new GetMyAddressesTool(profile as unknown as ProfileService);

    const output = await tool.execute({ userId: 'u1' });

    expect(profile.listAddresses).toHaveBeenCalledWith('u1');
    expect(output).toEqual({
      result: {
        addresses: [
          { id: ADDRESS_ID, label: 'Nhà', district: 'Quận 7', city: 'TP HCM', isDefault: true },
        ],
      },
    });
    expect(tool.argsSchema.safeParse({ userId: 'u2' }).success).toBe(false);
  });
});

describe('get_availability', () => {
  const profile = { getOwnedAddress: jest.fn() };
  const availability = { getAvailability: jest.fn() };
  const tool = new GetAvailabilityTool(
    profile as unknown as ProfileService,
    availability as unknown as TechnicianAvailabilityService,
  );
  beforeEach(() => jest.resetAllMocks());

  it('checks the area of the customer’s own address and answers in Vietnam time', async () => {
    profile.getOwnedAddress.mockResolvedValue(home);
    availability.getAvailability.mockResolvedValue(slot);

    const output = await tool.execute(
      { userId: 'u1' },
      { serviceId: SERVICE_ID, addressId: ADDRESS_ID, scheduledStart: START },
    );

    expect(profile.getOwnedAddress).toHaveBeenCalledWith('u1', ADDRESS_ID);
    expect(availability.getAvailability).toHaveBeenCalledWith({
      serviceId: SERVICE_ID,
      area: '12 Nguyễn Văn Linh, Tân Phong, Quận 7, TP HCM',
      scheduledStart: START,
    });
    expect(output.result).toEqual({
      start: '19/12/2026 09:00',
      end: '19/12/2026 11:00',
      available: true,
      freeTechnicians: 2,
    });
  });

  it('answers NOT_FOUND for an address of someone else, without looking at availability', async () => {
    profile.getOwnedAddress.mockResolvedValue(null);
    await expect(
      tool.execute(
        { userId: 'u1' },
        { serviceId: SERVICE_ID, addressId: ADDRESS_ID, scheduledStart: START },
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(availability.getAvailability).not.toHaveBeenCalled();
  });

  it('wants a time with its offset', () => {
    const args = { serviceId: SERVICE_ID, addressId: ADDRESS_ID };
    expect(tool.argsSchema.safeParse({ ...args, scheduledStart: START }).success).toBe(true);
    expect(
      tool.argsSchema.safeParse({ ...args, scheduledStart: '2026-12-19T09:00:00' }).success,
    ).toBe(false);
  });
});

describe('create_booking_draft', () => {
  const catalog = { quote: jest.fn() };
  const profile = { getOwnedAddress: jest.fn() };
  const availability = { assertCapacity: jest.fn() };
  const tool = new CreateBookingDraftTool(
    catalog as unknown as CatalogService,
    profile as unknown as ProfileService,
    availability as unknown as TechnicianAvailabilityService,
  );
  const args = tool.argsSchema.parse({
    serviceId: SERVICE_ID,
    addressId: ADDRESS_ID,
    scheduledStart: START,
    note: 'Gọi trước khi đến',
  });

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now: new Date('2026-12-12T01:00:00.000Z') });
    catalog.quote.mockResolvedValue({
      ...quote,
      booking: {
        service: { id: SERVICE_ID, title: 'Vệ sinh máy lạnh' },
        durationMin: 120,
        addOns: [],
      },
    });
    profile.getOwnedAddress.mockResolvedValue(home);
    availability.assertCapacity.mockResolvedValue(slot);
  });
  afterEach(() => jest.useRealTimers());

  it('builds a draft card holding the exact body of POST /bookings, and books nothing', async () => {
    const output = await tool.execute({ userId: 'u1' }, args);

    expect(catalog.quote).toHaveBeenCalledWith(
      args,
      new Date('2026-12-12T01:00:00.000Z'),
      undefined,
      'u1',
    );
    expect(availability.assertCapacity).toHaveBeenCalledWith(
      {
        serviceId: SERVICE_ID,
        area: '12 Nguyễn Văn Linh, Tân Phong, Quận 7, TP HCM',
        scheduledStart: START,
      },
      new Date('2026-12-12T01:00:00.000Z'),
    );
    expect(output.card).toEqual({
      type: 'BOOKING_DRAFT',
      draft: {
        id: expect.any(String),
        serviceTitle: 'Vệ sinh máy lạnh',
        scheduledStart: slot.scheduledStart,
        scheduledEnd: slot.scheduledEnd,
        address: {
          id: ADDRESS_ID,
          label: 'Nhà',
          line1: '12 Nguyễn Văn Linh',
          ward: 'Tân Phong',
          district: 'Quận 7',
          city: 'TP HCM',
        },
        quote,
        expiresAt: '2026-12-12T01:15:00.000Z',
        request: {
          serviceId: SERVICE_ID,
          addOnIds: [],
          addressId: ADDRESS_ID,
          scheduledStart: START,
          note: 'Gọi trước khi đến',
        },
      },
    });
  });

  it('tells the model the draft is not booked yet, without the street address', async () => {
    const output = await tool.execute({ userId: 'u1' }, args);

    expect(output.result).toEqual({
      draftId: expect.any(String),
      status: 'Chưa đặt: chờ khách bấm Xác nhận trên thẻ',
      serviceTitle: 'Vệ sinh máy lạnh',
      start: '19/12/2026 09:00',
      end: '19/12/2026 11:00',
      addressLabel: 'Nhà',
      total: 320_000,
      expiresAt: '12/12/2026 08:15',
    });
    expect(JSON.stringify(output.result)).not.toContain('Nguyễn Văn Linh');
  });

  it('answers NOT_FOUND for an address of someone else and lets a business error through to the model', async () => {
    profile.getOwnedAddress.mockResolvedValueOnce(null);
    await expect(tool.execute({ userId: 'u1' }, args)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(availability.assertCapacity).not.toHaveBeenCalled();

    availability.assertCapacity.mockRejectedValueOnce(
      AppException.conflict('TECHNICIAN_AVAILABILITY_NONE', 'Không còn kỹ thuật viên'),
    );
    await expect(tool.execute({ userId: 'u1' }, args)).rejects.toMatchObject({
      code: 'TECHNICIAN_AVAILABILITY_NONE',
    });
  });

  it('refuses a customer id, a preferred technician, a price or a field it does not know', () => {
    const base = { serviceId: SERVICE_ID, addressId: ADDRESS_ID, scheduledStart: START };
    expect(tool.argsSchema.safeParse(base).success).toBe(true);
    for (const extra of [
      { userId: 'u2' },
      { customerId: 'u2' },
      { preferredTechnicianId: SERVICE_ID },
      { total: 1 },
    ]) {
      expect(tool.argsSchema.safeParse({ ...base, ...extra }).success).toBe(false);
    }
  });
});
