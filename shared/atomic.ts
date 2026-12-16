import { z } from 'zod';
export const ticket = z.string().regex(/^[a-f0-9]{64}$/);
export const receipt = z
  .object({
    ticket,
    applied: z.boolean(),
    action: z.enum(['restore', 'create_new', 'replace_existing']),
    oldCount: z.number().int().nonnegative(),
    insertedCount: z.number().int().positive(),
    label: z.string().nullable(),
    folderId: z.string().uuid().nullable().optional(),
  })
  .strict();
