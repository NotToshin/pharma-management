import { z } from "zod";

/**
 * HR job title (`Role`) payload. The name is all the form collects; the code is
 * derived server-side and reserved security codes are rejected by the service.
 */
export const createHrRoleSchema = z.object({
  body: z.object({
    name: z
      .string()
      .trim()
      .min(1, "Role name is required")
      .max(120, "Role name is too long"),
  }),
});

export const hrRoleIdParamSchema = z.object({
  params: z.object({
    id: z.string().min(1, "Role ID is required"),
  }),
});
