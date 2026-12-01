import { Logger } from '@nestjs/common';
import { ErrorCode } from '@homecare/shared';
import { AppException } from '../../common/http/app.exception';

/**
 * The `{ code, message }` a socket client receives. The HTTP exception filter does not run for
 * WebSocket, so unknown errors are logged here and their details never reach the client.
 */
export function toSocketError(
  error: unknown,
  logger: Logger,
): { code: ErrorCode; message: string } {
  if (error instanceof AppException) {
    return { code: error.code, message: error.message };
  }
  logger.error({ err: error }, 'Unhandled realtime error');
  return { code: ErrorCode.INTERNAL, message: 'Hệ thống đang gặp sự cố, vui lòng thử lại' };
}
