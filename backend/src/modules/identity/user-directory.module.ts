import { Module } from '@nestjs/common';
import { LoginThrottleService } from './login-throttle.service';
import { PasswordConfirmService } from './password-confirm.service';
import { PasswordService } from './password.service';
import { TechnicianAccountAdminService } from './technician-account-admin.service';
import { UserDirectoryService } from './user-directory.service';

/** Safe to import in the worker: unlike IdentityModule it has no controllers and no JWT setup. */
@Module({
  providers: [
    UserDirectoryService,
    TechnicianAccountAdminService,
    PasswordConfirmService,
    PasswordService,
    LoginThrottleService,
  ],
  exports: [UserDirectoryService, TechnicianAccountAdminService, PasswordConfirmService],
})
export class UserDirectoryModule {}
