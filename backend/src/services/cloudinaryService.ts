import crypto from "crypto";
import config from "../config";
import { AppError } from "../errors";
import type { UploadResource } from "../validations/uploadValidation";

const RESOURCE_FOLDERS: Record<UploadResource, string> = {
  profile: "ak-pharma/profile-pictures",
  medicine: "ak-pharma/medicines",
  product: "ak-pharma/products",
  general: "ak-pharma/uploads",
};

const ALLOWED_FORMATS = "jpg,jpeg,png,webp";

export interface CloudinaryUploadSignature {
  uploadUrl: string;
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  resource: UploadResource;
  params: {
    allowed_formats: string;
    folder: string;
    public_id: string;
  };
}

function isConfigured(): boolean {
  return Boolean(
    config.cloudinary.cloud_name &&
      config.cloudinary.api_key &&
      config.cloudinary.api_secret
  );
}

/**
 * Cloudinary expects every signed parameter (except file, api_key, signature,
 * cloud_name, and resource_type) sorted alphabetically and joined with `&`,
 * followed by the API secret. SHA-1 is the Cloudinary signature algorithm.
 */
function signParams(
  params: Record<string, string>,
  apiSecret: string
): string {
  const toSign = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");

  return crypto
    .createHash("sha1")
    .update(`${toSign}${apiSecret}`)
    .digest("hex");
}

export const cloudinaryService = {
  generateUploadSignature(resource: UploadResource): CloudinaryUploadSignature {
    if (!isConfigured()) {
      throw new AppError(
        "Cloudinary signed uploads are not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in the backend environment.",
        503
      );
    }

    const { cloud_name, api_key, api_secret } = config.cloudinary;
    const timestamp = Math.floor(Date.now() / 1000);
    const folder = RESOURCE_FOLDERS[resource];
    const publicId = `${resource}-${crypto.randomUUID()}`;

    const signedParams: Record<string, string> = {
      allowed_formats: ALLOWED_FORMATS,
      folder,
      public_id: publicId,
      timestamp: String(timestamp),
    };

    return {
      uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(
        cloud_name
      )}/image/upload`,
      cloudName: cloud_name,
      apiKey: api_key,
      timestamp,
      signature: signParams(signedParams, api_secret),
      resource,
      params: {
        allowed_formats: ALLOWED_FORMATS,
        folder,
        public_id: publicId,
      },
    };
  },
};
