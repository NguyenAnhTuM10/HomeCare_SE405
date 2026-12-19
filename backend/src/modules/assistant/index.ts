// Public API of the assistant module: other modules import only from here (enforced by ESLint).
// Nothing else is exposed: no other module needs the assistant.
export { AssistantModule } from './assistant.module';
// HC-95: the support bot, for the `worker` role
export { AssistantWorkerModule } from './assistant-worker.module';
// HC-75: MCP server over the booking chat tools, for its own process (`src/mcp.ts`)
export { AssistantMcpModule } from './assistant-mcp.module';
export { AssistantMcpService } from './service/assistant-mcp.service';
// HC-95: index of docs/policies/ for the policy search, for its own process (`src/assistant-index.ts`)
export { AssistantIndexModule } from './assistant-index.module';
export { PolicyIndexer } from './service/policy-indexer.service';
