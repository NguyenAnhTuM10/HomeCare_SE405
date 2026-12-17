import { Module } from '@nestjs/common';
import { UserDirectoryService } from './user-directory.service';

/** Safe to import in the worker: unlike IdentityModule it has no controllers and no JWT setup. */
@Module({
  providers: [UserDirectoryService],
  exports: [UserDirectoryService],
})
export class UserDirectoryModule {}
