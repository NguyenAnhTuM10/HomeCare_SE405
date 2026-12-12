import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../../common/http/app.exception';

/** The model failed, was overloaded or out of quota, or the minute ceiling is used up; the app says "busy" and lets the customer retry */
export function assistantUnavailable(): AppException {
  return new AppException(
    'ASSISTANT_UNAVAILABLE',
    'Trợ lý đang bận, vui lòng thử lại sau',
    HttpStatus.SERVICE_UNAVAILABLE,
  );
}

/** No `AI_API_KEY` in this environment: the assistant is switched off */
export function assistantNotConfigured(): AppException {
  return new AppException(
    'ASSISTANT_NOT_CONFIGURED',
    'Trợ lý AI chưa được cấu hình',
    HttpStatus.SERVICE_UNAVAILABLE,
  );
}
