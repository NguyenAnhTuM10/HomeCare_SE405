import { Module } from '@nestjs/common';
import { CoreModule } from './common/core.module';
import { AssistantMcpModule } from './modules/assistant';

/**
 * Root module of the MCP process (HC-75): the shared kernel and the assistant tools, nothing else.
 * No HTTP, no worker, no model: the MCP client (e.g. Claude Desktop) is the one talking to its own model.
 */
@Module({
  imports: [CoreModule, AssistantMcpModule],
})
export class McpModule {}
