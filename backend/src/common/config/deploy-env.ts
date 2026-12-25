/**
 * Đang chạy ở đâu: máy dev, staging hay production. Container trên staging cũng chạy NODE_ENV=production (cùng image,
 * cùng mức bảo mật), nên chỉ DEPLOY_ENV mới phân biệt được hai nơi. Server không ghi DEPLOY_ENV thì coi như production,
 * để quên cấu hình chỉ làm tắt đồ demo chứ không bật nhầm.
 */
export type DeployEnv = 'local' | 'staging' | 'production';

export function deployEnvOf(env: { NODE_ENV?: string; DEPLOY_ENV?: string }): DeployEnv {
  if (env.DEPLOY_ENV === 'staging') return 'staging';
  if (env.DEPLOY_ENV || env.NODE_ENV === 'production') return 'production';
  return 'local';
}

/** Dữ liệu mẫu và tài khoản mật khẩu chung chỉ được vào máy dev và staging. Gọi ở dòng đầu mọi script seed. */
export function assertSampleDataAllowed(env: { NODE_ENV?: string; DEPLOY_ENV?: string }) {
  if (deployEnvOf(env) === 'production')
    throw new Error('Refusing to write sample data to a production database');
}
