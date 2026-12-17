import { Module } from '@nestjs/common';
import { MailService } from './mail.service';

/** Import where email is sent. Safe in both roles (api and worker): it opens no connection until a send. */
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
