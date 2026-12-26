/**
 * Public API of the identity module. Other modules import ONLY from here:
 *   import { CurrentUser, Roles, AuthenticatedUser } from '../identity';
 */
export { IdentityModule } from './identity.module';
export { UserDirectoryModule } from './user-directory.module';
export { UserDirectoryService, type UserContact } from './user-directory.service';
// Ví: nhập lại mật khẩu trước khi rút tiền.
export { PasswordConfirmService } from './password-confirm.service';
// HC-42: tạo tài khoản KTV + liệt kê cho màn quản lý (không kéo JWT/controller vào worker).
export {
  TechnicianAccountAdminService,
  TechnicianCodeConflictError,
  type AdminTechnicianAccount,
  type TechnicianAccountRow,
} from './technician-account-admin.service';
export { JwtAuthGuard } from './guards/jwt-auth.guard';
export { RolesGuard } from './guards/roles.guard';
export { TokenService } from './token.service';
// HC-21: profile đọc/ghi tên và số điện thoại qua service này thay vì truy vấn bảng users.
export { IdentityAccountService } from './account.service';
export type { AccountContact } from './account.service';
export { CurrentUser } from './decorators/current-user.decorator';
export { Roles } from './decorators/roles.decorator';
export { Authenticated } from '../../common/http/authenticated.decorator';
export { Public } from '../../common/http/public.decorator';
export type { AuthenticatedUser } from './identity.types';
