import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { AuditService } from '../../../common/audit/audit.service';
import type { TokenService } from '../../identity';
import { MCP_TOOL_NAMES } from '../mcp/mcp-tools';
import type { AssistantTool } from '../tools/assistant-tool';
import type { AssistantToolRegistry } from '../tools/assistant-tool.registry';
import { AssistantMcpService } from './assistant-mcp.service';

const env = { MCP_EMAIL: 'khach@homecare.local', MCP_PASSWORD: 'mat-khau' };

function fakeRegistry(): AssistantToolRegistry {
  const tool = (name: string) =>
    ({ name, description: name, parameters: { type: 'object' } }) as unknown as AssistantTool;
  return { get: (name: string) => tool(name) } as unknown as AssistantToolRegistry;
}

describe('AssistantMcpService', () => {
  const tokens = {
    verifyAccessToken: jest.fn().mockResolvedValue({ sub: 'u1', role: 'CUSTOMER', sid: 's1' }),
    revokeSession: jest.fn().mockResolvedValue(undefined),
  };
  const service = new AssistantMcpService(
    fakeRegistry(),
    tokens as unknown as TokenService,
    { record: jest.fn() } as unknown as AuditService,
  );
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ accessToken: 'jwt' }), { status: 200 }));
  });

  afterEach(() => fetchSpy.mockRestore());

  it('does not start nor log in without the MCP credentials', async () => {
    const [, serverSide] = InMemoryTransport.createLinkedPair();

    await expect(service.start(serverSide, {}, { MCP_EMAIL: env.MCP_EMAIL })).rejects.toThrow(
      'Cấu hình MCP không hợp lệ',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('logs in, serves the tools and revokes the login session when the client leaves', async () => {
    const onClose = jest.fn().mockResolvedValue(undefined);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();

    await service.start(serverSide, { onClose }, env);
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    await client.connect(clientSide);

    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([...MCP_TOOL_NAMES]);
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://localhost:4000/api/v1/auth/login',
      expect.objectContaining({ method: 'POST' }),
    );

    await client.close();
    await new Promise((resolve) => setImmediate(resolve));
    expect(tokens.revokeSession).toHaveBeenCalledWith('s1', 'mcp_closed');
    expect(onClose).toHaveBeenCalled();
  });
});
