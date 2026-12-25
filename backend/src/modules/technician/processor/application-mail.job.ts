/** Hợp đồng job gửi thư kết quả đơn KTV (spec đơn KTV §2). Chỉ mang mã đơn, không mang email hay lý do. */
import { z } from 'zod';
import { defineJob } from '../../../infra/queue';

export const applicationMailSchema = z.object({ applicationId: z.uuid() }).strict();

export const APPLICATION_MAIL = defineJob({
  queueName: 'technician-application',
  name: 'technician.application-mail',
  schema: applicationMailSchema,
});
