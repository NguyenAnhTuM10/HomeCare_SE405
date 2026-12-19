import { Logger } from '@nestjs/common';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  type CallToolResult,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import type { AgentToolSet, AssistantTool } from '../tools/assistant-tool';
import { MCP_TOOL_NAMES, toInputSchema } from './mcp-tools';

/** The customer the whole MCP session acts for, taken from a verified login, never from a tool argument */
export interface McpCustomer {
  userId: string;
  /** Login session (`sid` of the access token); every tool call is audited against it */
  sessionId: string;
}

export interface AssistantMcpServerDeps {
  tools: AgentToolSet;
  customer: McpCustomer;
  audit: AuditService;
}

const SERVER_INFO = { name: 'homecare-assistant', version: '0.1.0' };

const INSTRUCTIONS = [
  'Công cụ của trợ lý đặt lịch HomeCare, chạy với tài khoản khách đã đăng nhập.',
  'Chỉ nêu giá, giờ và trạng thái có trong kết quả công cụ.',
  'create_booking_draft chỉ tạo lịch nháp, không đặt lịch: lịch thật chỉ tạo khi khách bấm Xác nhận trong app.',
  'Không có công cụ thanh toán, hủy hay hoàn tiền.',
].join(' ');

const logger = new Logger('AssistantMcpServer');

/**
 * MCP server over the booking chat tools (HC-75). A thin layer: it lists the allowed tools and runs them exactly
 * like `AgentRunner` does (zod `.strict()` check, customer from the session, business errors returned as text,
 * audit of the tool name and outcome only). The low-level `Server` is used on purpose: the tools already carry
 * their JSON description and zod schema, so `McpServer` would only convert them a second time.
 */
export function createAssistantMcpServer({
  tools,
  customer,
  audit,
}: AssistantMcpServerDeps): Server {
  const exposed = new Map<string, AssistantTool>();
  for (const name of MCP_TOOL_NAMES) {
    const tool = tools.get(name);
    if (!tool) throw new Error(`MCP: thiếu công cụ ${name} trong registry`);
    exposed.set(name, tool);
  }

  const server = new Server(SERVER_INFO, {
    capabilities: { tools: {} },
    instructions: INSTRUCTIONS,
  });

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [...exposed.values()].map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: toInputSchema(tool.parameters),
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const { name, arguments: args = {} } = request.params;
    const tool = exposed.get(name);
    let result: Record<string, unknown> | undefined;
    let error: string | undefined;

    if (!tool) {
      error = `Không có công cụ ${name}`;
    } else {
      const parsed = tool.argsSchema.safeParse(args);
      if (!parsed.success) {
        error = `Tham số không hợp lệ: ${parsed.error.issues
          .map((issue) => `${issue.path.join('.') || 'args'}: ${issue.message}`)
          .join('; ')}`;
      } else {
        try {
          // The card is for the app; the client gets only what the model of the booking chat gets
          ({ result } = await tool.execute({ userId: customer.userId }, parsed.data));
        } catch (caught) {
          if (caught instanceof AppException) {
            error = caught.message;
          } else {
            // Over stdio there is no HTTP 500: log on stderr and tell the client without internal details
            logger.error({ err: caught, tool: name }, 'MCP tool failed');
            error = 'Lỗi hệ thống, vui lòng thử lại sau';
          }
        }
      }
    }

    await audit.record({
      action: 'assistant.tool_called',
      entityType: 'assistant_mcp_session',
      entityId: customer.sessionId,
      actorId: customer.userId,
      actorRole: 'CUSTOMER',
      metadata: { tool: name, ok: error === undefined, via: 'mcp' },
    });

    return error === undefined
      ? { content: [{ type: 'text', text: JSON.stringify(result) }] }
      : { content: [{ type: 'text', text: error }], isError: true };
  });

  return server;
}
