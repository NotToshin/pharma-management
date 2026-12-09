import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().email("Invalid email format"),
  password: z.string().min(1, "Password is required"),
});

/**
 * Cloudinary delivery URLs are the only profile image URLs the API accepts.
 * Signed uploads return the standard `res.cloudinary.com/<cloud>/image/upload/...`
 * delivery host, so a submitted URL can be verified without storing Cloudinary
 * credentials on the backend.
 */
export const cloudinaryImageUrlSchema = z
  .string()
  .trim()
  .min(1, "Avatar URL is required")
  .max(2048, "Avatar URL is too long")
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        url.hostname === "res.cloudinary.com" &&
        url.pathname.includes("/image/upload/")
      );
    } catch {
      return false;
    }
  }, "Avatar must be a secure Cloudinary image URL");

export const updateProfileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Name is required")
      .max(120, "Name is too long")
      .optional(),
    avatar: cloudinaryImageUrlSchema.optional(),
  })
  .refine((data) => data.name !== undefined || data.avatar !== undefined, {
    message: "Provide a name or avatar to update.",
  });

export type LoginInput = z.infer<typeof loginSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
