import { z } from 'zod';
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
