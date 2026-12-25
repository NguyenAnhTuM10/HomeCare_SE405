/** Dữ liệu biểu mẫu hai bước và kiểm từng trường theo hợp đồng đơn KTV §2. */
import {
  submitTechnicianApplicationSchema,
  type SubmitTechnicianApplicationInput,
} from '@homecare/shared';

export const CONTACT_FIELDS = ['fullName', 'phone', 'email'] as const;
export const TRADE_FIELDS = [
  'skills',
  'serviceAreas',
  'experienceYears',
  'certificates',
  'introduction',
] as const;
export type ApplicationField = (typeof CONTACT_FIELDS)[number] | (typeof TRADE_FIELDS)[number];
export type FieldErrors = Partial<Record<ApplicationField, string>>;
export type ApplicationForm = Omit<SubmitTechnicianApplicationInput, 'experienceYears'> & {
  experienceYears: string;
};

const contactSchema = submitTechnicianApplicationSchema.pick({
  fullName: true,
  phone: true,
  email: true,
});

const labels: Record<ApplicationField, string> = {
  fullName: 'Nhập họ và tên từ 2 đến 100 ký tự, không có chữ số.',
  phone: 'Nhập số điện thoại hợp lệ.',
  email: 'Nhập địa chỉ email hợp lệ.',
  skills: 'Chọn ít nhất một kỹ năng.',
  serviceAreas: 'Chọn ít nhất một khu vực.',
  experienceYears: 'Nhập số năm từ 0 đến 60.',
  certificates: 'Chứng chỉ tối đa 500 ký tự.',
  introduction: 'Giới thiệu tối đa 500 ký tự.',
};

export function fieldErrors(issues: readonly { path: readonly PropertyKey[] }[]): FieldErrors {
  const errors: FieldErrors = {};
  for (const {
    path: [field],
  } of issues) {
    const match = [...CONTACT_FIELDS, ...TRADE_FIELDS].find((key) => field === key);
    if (match) errors[match] = labels[match];
  }
  return errors;
}

export function validateContact({ fullName, phone, email }: ApplicationForm): FieldErrors {
  const result = contactSchema.safeParse({ fullName, phone, email });
  return result.success ? {} : fieldErrors(result.error.issues);
}

export function validateApplication(values: ApplicationForm) {
  // Ô trống cần báo lỗi, còn 0 là số năm kinh nghiệm hợp lệ.
  const experience = values.experienceYears.trim();
  return submitTechnicianApplicationSchema.safeParse({
    ...values,
    experienceYears: /^\d+$/.test(experience) ? Number(experience) : Number.NaN,
  });
}

export function toggleSelection<T>(values: T[], value: T): T[] {
  return values.includes(value)
    ? values.filter((current) => current !== value)
    : [...values, value];
}
