/** Worker: người dùng đổi họ tên ở hồ sơ thì bỏ tên đã nhớ, để chợ và cộng đồng hiện tên mới ngay. */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { z } from 'zod';
import { PeopleDirectoryService } from '../service/people-directory.service';

const profileUpdated = z.object({ userId: z.uuid() });

@Injectable()
export class PeopleCacheListener {
  constructor(private readonly people: PeopleDirectoryService) {}

  @OnEvent('identity.profile_updated', { suppressErrors: false })
  async onProfileUpdated(event: unknown): Promise<void> {
    await this.people.forget([profileUpdated.parse(event).userId]);
  }
}
