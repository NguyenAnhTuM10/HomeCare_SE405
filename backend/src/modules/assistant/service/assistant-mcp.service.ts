import { Injectable, Logger } from '@nestjs/common';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { z } from 'zod';
import { AuditService } from '../../../common/audit/audit.service';
import { TokenService } from '../../identity';
import { createAssistantMcpServer } from '../mcp/assistant-mcp.server';
import { loginAsCustomer, mcpEnvSchema } from '../mcp/mcp-login';
import { AssistantToolRegistry } from '../tools/assistant-tool.registry';

export interface McpStartOptions {
  /** Called once the client is gone and the login session is revoked */
  onClose?: () => Promise<void>;
}

/**
 * Starts the MCP server of the assistant (HC-75): log the customer in, then serve the tools on `transport`.
 * The login session lives as long as the connection: it is revoked when the client disconnects.
 */
@Injectable()
export class AssistantMcpService {
  private readonly logger = new Logger(AssistantMcpService.name);

  constructor(
    private readonly tools: AssistantToolRegistry,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
  ) {}

  async start(
    transport: Transport,
    options: McpStartOptions = {},
    rawEnv: NodeJS.ProcessEnv = process.env,
  ): Promise<Server> {
    const parsed = mcpEnvSchema.safeParse(rawEnv);
    if (!parsed.success) {
      throw new Error(`Cấu hình MCP không hợp lệ:\n${z.prettifyError(parsed.error)}`);
    }
    const customer = await loginAsCustomer(parsed.data, this.tokens);
    const server = createAssistantMcpServer({ tools: this.tools, customer, audit: this.audit });
    server.onclose = () => {
      void this.tokens
        .revokeSession(customer.sessionId, 'mcp_closed')
        .catch((err: unknown) => this.logger.warn({ err }, 'Could not revoke the MCP session'))
        .then(() => options.onClose?.());
    };
    await server.connect(transport);
    return server;
  }
}
