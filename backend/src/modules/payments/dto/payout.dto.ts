import { markPayoutTransferredSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class MarkPayoutTransferredDto extends createZodDto(markPayoutTransferredSchema) {}
