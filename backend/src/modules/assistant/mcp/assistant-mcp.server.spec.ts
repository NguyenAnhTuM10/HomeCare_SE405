import { Logger } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { ServiceView } from '@homecare/shared';
import { z } from 'zod';
import type { AuditService } from '../../../common/audit/audit.service';
import type { BookingQueryService } from '../../booking';
import type { CatalogService } from '../../catalog';
import type { ProfileService } from '../../profile';
import type { TechnicianAvailabilityService } from '../../technician';
import type { AgentToolSet, AssistantTool } from '../tools/assistant-tool';
import { AssistantToolRegistry } from '../tools/assistant-tool.registry';
import { CreateBookingDraftTool } from '../tools/create-booking-draft.tool';
import { GetAvailabilityTool } from '../tools/get-availability.tool';
import { GetMyAddressesTool } from '../tools/get-my-addresses.tool';
import { GetMyBookingsTool } from '../tools/get-my-bookings.tool';
import { GetQuoteTool } from '../tools/get-quote.tool';
import { GetServiceOptionsTool } from '../tools/get-service-options.tool';
import { SearchServicesTool } from '../tools/search-services.tool';
import { createAssistantMcpServer } from './assistant-mcp.server';
import { MCP_TOOL_NAMES, type McpInputSchema } from './mcp-tools';

const UUID = '0197f2a0-5b1e-7c3a-9d4f-1a2b3c4d5e6f';
const customer = { userId: 'u-mcp', sessionId: 'sid-1' };

const service: ServiceView = {
  id: 's1',
  code: 'CLEAN-1',
  domain: 'CLEANING',
  title: 'Dọn nhà',
  subtitle: '2 giờ',
  description: 'mô tả',
  includedAreas: [],
  basePrice: 200_000,
  durationMin: 120,
  responseLabel: null,
  demandLabel: 'Cao',
};

function buildRegistry() {
  const catalog = {
    listServices: jest.fn().mockResolvedValue([service]),
    quote: jest.fn().mockResolvedValue({ booking: {}, total: 200_000 }),
  };
  const profile = { getOwnedAddress: jest.fn().mockResolvedValue(null), listAddresses: jest.fn() };
  const bookings = { listOwned: jest.fn().mockResolvedValue({ items: [] }) };
  const availability = {};
  const c = catalog as unknown as CatalogService;
  const p = profile as unknown as ProfileService;
  const a = availability as unknown as TechnicianAvailabilityService;
  const registry = new AssistantToolRegistry(
    new SearchServicesTool(c),
    new GetServiceOptionsTool(c),
    new GetQuoteTool(c),
    new GetMyAddressesTool(p),
    new GetAvailabilityTool(p, a),
    new CreateBookingDraftTool(c, p, a),
    new GetMyBookingsTool(bookings as unknown as BookingQueryService),
  );
  return { registry, catalog, profile, bookings };
}

/** A tool of the support entry that must never be opened over MCP */
const handoff: AssistantTool = {
  name: 'handoff_to_staff',
  description: 'Chuyển nhân viên',
  parameters: { type: 'object', properties: {} },
  argsSchema: z.object({}).strict(),
  execute: jest.fn(),
};

function withHandoff(registry: AgentToolSet): AgentToolSet {
  return {
    get: (name) => (name === handoff.name ? handoff : registry.get(name)),
    declarations: () => [...registry.declarations(), handoff],
  };
}

function textOf(result: CallToolResult): string {
  const [first] = result.content;
  return first?.type === 'text' ? first.text : '';
}

function propertyNames(schema: McpInputSchema): string[] {
  return Object.entries(schema.properties ?? {}).flatMap(([key, value]) => [
    key,
    ...propertyNames(value),
  ]);
}

describe('assistant MCP server', () => {
  let deps: ReturnType<typeof buildRegistry>;
  let audit: { record: jest.Mock };
  let server: Server;
  let client: Client;

  beforeEach(async () => {
    deps = buildRegistry();
    audit = { record: jest.fn().mockResolvedValue(undefined) };
    server = createAssistantMcpServer({
      tools: withHandoff(deps.registry),
      customer,
      audit: audit as unknown as AuditService,
    });
    client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  });

  afterEach(async () => {
    await client.close();
  });

  async function call(name: string, args: Record<string, unknown> = {}) {
    return (await client.callTool({ name, arguments: args })) as CallToolResult;
  }

  it('answers initialize with its name, the tools capability and the booking rules', () => {
    expect(client.getServerVersion()).toEqual({ name: 'homecare-assistant', version: '0.1.0' });
    expect(client.getServerCapabilities()?.tools).toBeDefined();
    expect(client.getInstructions()).toContain('không đặt lịch');
  });

  it('lists exactly the seven booking chat tools, never handoff_to_staff', async () => {
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name)).toEqual([...MCP_TOOL_NAMES]);
    expect(tools.map((tool) => tool.name)).not.toContain('handoff_to_staff');
  });

  it('opens no write tool except the booking draft', () => {
    const writes = MCP_TOOL_NAMES.filter(
      (name) => !name.startsWith('get_') && !name.startsWith('search_'),
    );
    expect(writes).toEqual(['create_booking_draft']);
  });

  it('describes every input as a closed object with no userId and no price field', async () => {
    const { tools } = await client.listTools();

    for (const tool of tools) {
      const schema = tool.inputSchema as McpInputSchema;
      expect(schema).toMatchObject({ type: 'object', additionalProperties: false });
      expect(propertyNames(schema)).not.toContain('userId');
    }
    const draft = tools.find((tool) => tool.name === 'create_booking_draft');
    const fields = propertyNames(draft?.inputSchema as McpInputSchema);
    expect(fields).toEqual(expect.arrayContaining(['serviceId', 'addressId', 'scheduledStart']));
    expect(fields).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/preferredTechnicianId|price|total|amount/i)]),
    );
  });

  it('runs a tool, returns only what the model sees and audits the name and outcome', async () => {
    const result = await call('search_services', { domain: 'CLEANING' });

    expect(result.isError).toBeFalsy();
    const body = JSON.parse(textOf(result)) as Record<string, unknown>;
    expect(body).toEqual({ services: [expect.objectContaining({ id: 's1', basePrice: 200_000 })] });
    expect(body).not.toHaveProperty('card');
    expect(deps.catalog.listServices).toHaveBeenCalledWith('CLEANING');
    expect(audit.record).toHaveBeenCalledWith({
      action: 'assistant.tool_called',
      entityType: 'assistant_mcp_session',
      entityId: 'sid-1',
      actorId: 'u-mcp',
      actorRole: 'CUSTOMER',
      metadata: { tool: 'search_services', ok: true, via: 'mcp' },
    });
  });

  it('acts for the logged-in customer only and refuses a userId argument', async () => {
    const refused = await call('get_my_bookings', { userId: 'someone-else' });

    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain('Tham số không hợp lệ');
    expect(deps.bookings.listOwned).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { tool: 'get_my_bookings', ok: false, via: 'mcp' } }),
    );

    await call('get_my_bookings', { tab: 'upcoming' });
    expect(deps.bookings.listOwned).toHaveBeenCalledWith('u-mcp', { tab: 'upcoming', limit: 5 });
  });

  it('refuses unknown fields on every tool', async () => {
    const draft = { serviceId: UUID, addressId: UUID, scheduledStart: '2026-12-20T09:00:00+07:00' };
    const validArgs: Record<(typeof MCP_TOOL_NAMES)[number], Record<string, unknown>> = {
      search_services: {},
      get_service_options: {},
      get_quote: { serviceId: UUID },
      get_my_addresses: {},
      get_availability: draft,
      create_booking_draft: draft,
      get_my_bookings: {},
    };
    for (const name of MCP_TOOL_NAMES) {
      const result = await call(name, { ...validArgs[name], extra: 1 });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('Tham số không hợp lệ');
    }
    expect(deps.catalog.listServices).not.toHaveBeenCalled();
    expect(deps.catalog.quote).not.toHaveBeenCalled();
    expect(deps.profile.listAddresses).not.toHaveBeenCalled();
    expect(deps.profile.getOwnedAddress).not.toHaveBeenCalled();
    expect(deps.bookings.listOwned).not.toHaveBeenCalled();
  });

  it('refuses a price or a technician on the booking draft', async () => {
    const base = { serviceId: UUID, addressId: UUID, scheduledStart: '2026-12-20T09:00:00+07:00' };
    for (const extra of [{ total: 1 }, { preferredTechnicianId: UUID }, { userId: UUID }]) {
      const result = await call('create_booking_draft', { ...base, ...extra });
      expect(result.isError).toBe(true);
    }
    expect(deps.catalog.quote).not.toHaveBeenCalled();
  });

  it('returns a business error as text: the draft looks the address up for the session customer', async () => {
    const result = await call('create_booking_draft', {
      serviceId: UUID,
      addressId: UUID,
      scheduledStart: '2026-12-20T09:00:00+07:00',
    });

    expect(result).toMatchObject({ isError: true });
    expect(textOf(result)).toBe('Không tìm thấy địa chỉ');
    expect(deps.profile.getOwnedAddress).toHaveBeenCalledWith('u-mcp', UUID);
  });

  it('does not run a tool that is not opened over MCP', async () => {
    const result = await call('handoff_to_staff');

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Không có công cụ handoff_to_staff');
    expect(handoff.execute).not.toHaveBeenCalled();
  });

  it('hides the details of an unexpected error', async () => {
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    deps.catalog.listServices.mockRejectedValueOnce(new Error('db at 10.0.0.5 refused'));

    const result = await call('search_services');

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Lỗi hệ thống, vui lòng thử lại sau');
    expect(logError).toHaveBeenCalled();
    logError.mockRestore();
  });
});

describe('MCP tool set', () => {
  it('is the whole booking chat registry', () => {
    const { registry } = buildRegistry();
    expect(registry.declarations().map((tool) => tool.name)).toEqual([...MCP_TOOL_NAMES]);
  });

  it('refuses to start when a tool is missing', () => {
    const { registry } = buildRegistry();
    const partial: AgentToolSet = {
      get: (name) => (name === 'get_quote' ? undefined : registry.get(name)),
      declarations: () => registry.declarations(),
    };

    expect(() =>
      createAssistantMcpServer({
        tools: partial,
        customer,
        audit: {} as AuditService,
      }),
    ).toThrow('MCP: thiếu công cụ get_quote trong registry');
  });
});
