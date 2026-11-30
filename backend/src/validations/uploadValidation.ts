import { z } from "zod";

export const uploadResourceEnum = z.enum([
  "profile",
  "medicine",
  "product",
  "general",
]);

export const createUploadSignatureSchema = z.object({
  body: z.object({
    resource: uploadResourceEnum.default("general"),
  }),
});

export type UploadResource = z.infer<typeof uploadResourceEnum>;
export type CreateUploadSignatureInput = z.infer<
  typeof createUploadSignatureSchema
>["body"];
