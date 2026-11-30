import { z } from "zod";

export const profitLossQuerySchema = z.object({
  query: z.object({
    from: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD for the start date")
      .optional(),
    to: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD for the end date")
      .optional(),
  }),
});

export type ProfitLossQueryInput = z.infer<typeof profitLossQuerySchema>["query"];
