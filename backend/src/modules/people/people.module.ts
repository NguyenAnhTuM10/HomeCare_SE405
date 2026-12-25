/** Danh bạ công khai: phần dùng chung và phần nghe sự kiện chạy ở worker. */
import { Module } from '@nestjs/common';
import { UserDirectoryModule } from '../identity';
import { PeopleCacheListener } from './listener/people-cache.listener';
import { PeopleRepository } from './repository/people.repository';
import { PeopleDirectoryService } from './service/people-directory.service';

@Module({
  imports: [UserDirectoryModule],
  providers: [PeopleRepository, PeopleDirectoryService],
  exports: [PeopleDirectoryService, UserDirectoryModule],
})
export class PeopleModule {}

@Module({ imports: [PeopleModule], providers: [PeopleCacheListener] })
export class PeopleWorkerModule {}
