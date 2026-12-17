import { INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { RealtimeNamespace } from '@homecare/shared';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import { REDIS } from '../../infra/redis/redis.module';

/**
 * Largest packet a client may send. Clients only send small events on the socket (chat messages go
 * over REST), so this stays far below the 1 MB default.
 */
export const MAX_SOCKET_PACKET_BYTES = 16 * 1024;

type AdapterCommand = 'publish' | 'subscribe' | 'psubscribe' | 'unsubscribe' | 'punsubscribe';

/**
 * @socket.io/redis-adapter does not await these commands, so a rejection (Redis down or answering
 * with an error, connection already closed) would be unhandled and kill the process.
 */
function logRejections(client: Redis, commands: AdapterCommand[], logger: Logger): void {
  for (const command of commands) {
    const send = (client[command] as (...args: unknown[]) => Promise<unknown>).bind(client);
    Object.assign(client, {
      [command]: (...args: unknown[]) =>
        send(...args).catch((err: Error) =>
          logger.warn(`Socket.IO Redis adapter: ${command} failed: ${err.message}`),
        ),
    });
  }
}

/**
 * Socket.IO server whose rooms span every API replica: an emit is published to Redis, so it reaches
 * sockets held by other replicas. WebSocket only, so the load balancer needs no sticky sessions.
 * While Redis is unreachable, events still reach local sockets but are lost for other replicas.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly pubClient: Redis;
  private readonly subClient: Redis;

  constructor(app: INestApplicationContext) {
    super(app);
    const logger = new Logger(RedisIoAdapter.name);
    const redis = app.get<Redis>(REDIS);
    // Publishing gives up after the shared client's retry limit, so an outage cannot pile up
    // events in memory. Subscribing waits for Redis, however long it takes.
    this.pubClient = redis.duplicate();
    this.subClient = redis.duplicate({ maxRetriesPerRequest: null });
    logRejections(this.pubClient, ['publish'], logger);
    logRejections(
      this.subClient,
      ['subscribe', 'psubscribe', 'unsubscribe', 'punsubscribe'],
      logger,
    );
    for (const client of [this.pubClient, this.subClient]) {
      client.on('error', (err) => logger.error(`Socket.IO Redis adapter: ${err.message}`));
    }
  }

  override createIOServer(port: number, options?: Partial<ServerOptions>): Server {
    const server: Server = super.createIOServer(port, {
      ...options,
      transports: ['websocket'],
      maxHttpBufferSize: MAX_SOCKET_PACKET_BYTES,
    });
    server.adapter(createAdapter(this.pubClient, this.subClient));
    // Only the gateway namespaces authenticate, so nobody may stay on the default "/" namespace
    server.use((_socket, next) => next(new Error(`Use the ${RealtimeNamespace} namespace`)));
    return server;
  }

  /** Called by Nest after the Socket.IO servers are closed. */
  override async dispose(): Promise<void> {
    // Not quit(): it waits behind queued commands, which never finish while Redis is down
    this.pubClient.disconnect();
    this.subClient.disconnect();
  }
}
