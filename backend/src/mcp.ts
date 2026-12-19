import { existsSync } from 'node:fs';
import { Console } from 'node:console';
import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { McpModule } from './mcp.module';
import { AssistantMcpService } from './modules/assistant';

/** stdout carries the MCP protocol and nothing else, so every log line goes to stderr */
class StderrLogger extends ConsoleLogger {
  protected override printMessages(
    messages: unknown[],
    context?: string,
    logLevel?: LogLevel,
    _writeStreamType?: 'stdout' | 'stderr',
    errorStack?: unknown,
  ): void {
    super.printMessages(messages, context, logLevel, 'stderr', errorStack);
  }
}

/**
 * Entry point of the MCP server of the assistant (HC-75), over stdio for Claude Desktop.
 * Run with `pnpm --silent --filter @homecare/backend mcp` after `pnpm --filter @homecare/backend build`;
 * setup in docs/specs/assistant.md section 12.
 */
async function bootstrap(): Promise<void> {
  // A library printing with console.* would break the protocol: every console method writes to stderr.
  // Limit: nestjs-pino (CoreModule) still builds its logger on stdout; nothing here logs through it (no HTTP,
  // no provider injects PinoLogger), so never inject PinoLogger into a provider this process loads.
  globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });

  // ConfigModule copies into process.env only the variables of env.schema.ts, so MCP_* from backend/.env would be
  // dropped: load the file here first (variables already set, e.g. by Claude Desktop, win)
  if (existsSync('.env')) process.loadEnvFile('.env');

  const app = await NestFactory.createApplicationContext(McpModule, {
    logger: new StderrLogger(),
  });
  app.enableShutdownHooks();

  const server = await app.get(AssistantMcpService).start(new StdioServerTransport(), {
    onClose: () => app.close(),
  });
  // The client closed our stdin (Claude Desktop quit): stop instead of keeping the DB and Redis connections open
  process.stdin.once('end', () => void server.close());
}

bootstrap().catch((err: unknown) => {
  // The cause says why (API not running, database unreachable); never the password, which is only in the request
  const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : '';
  console.error(err instanceof Error ? `${err.message}${cause}` : err);
  process.exit(1);
});
