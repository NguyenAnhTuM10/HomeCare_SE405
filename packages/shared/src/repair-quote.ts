import { z } from 'zod';

// Spec resale §6.2: hợp đồng danh mục và hạn duyệt cho báo giá kiểm định.
export const INSPECTION_QUOTE_TTL_MIN = 15;
const inspectionRepairCategorySchema = z.enum(['WASHER', 'FRIDGE']);
export type InspectionRepairCategory = z.infer<typeof inspectionRepairCategorySchema>;
export const repairOptionsQuerySchema = z
  .object({ category: inspectionRepairCategorySchema.optional() })
  .strict();

const line = z
  .object({
    code: z.string().trim().min(1).max(80),
    price: z.number().int().positive().max(2147483647),
  })
  .strict();
export const repairProposalSchema = z
  .object({
    lines: z
      .array(line)
      .min(1)
      .max(30)
      .refine((rows) => new Set(rows.map((row) => row.code)).size === rows.length),
    note: z.string().trim().min(1).max(1000),
    photos: z.array(z.string().uuid()).min(1).max(6),
  })
  .strict();
export const repairDecisionSchema = z.object({ approved: z.boolean() }).strict();
export type RepairProposal = z.infer<typeof repairProposalSchema>;
export type RepairEstimate = Omit<RepairProposal, 'lines'> & {
  id: string;
  lines: Array<RepairProposal['lines'][number] & { title: string }>;
  amount: number;
  total: number;
  approved: boolean | null;
};

export const repairItemsSchema = z.array(
  z
    .object({
      code: z.string(),
      title: z.string(),
      minimum: z.number().int(),
      maximum: z.number().int(),
    })
    .strict(),
);
export type RepairItem = z.infer<typeof repairItemsSchema>[number];
export const onsiteSchema = z
  .object({
    repair: z.boolean(),
    canReportNoShow: z.boolean(),
    quote: z
      .object({ id: z.string().uuid(), approved: z.boolean().nullable(), amount: z.number().int() })
      .strict()
      .nullable(),
  })
  .strict();
export type Onsite = z.infer<typeof onsiteSchema>;

export const onsiteQuerySchema = z.object({ waiting: z.string().uuid().optional() }).strict();
