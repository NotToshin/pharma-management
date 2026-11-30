/**
 * Cloudinary signed image uploads.
 *
 * The browser asks the authenticated API for a short-lived signature, then
 * uploads the file directly to Cloudinary with that signature. The Cloudinary
 * API secret never leaves the backend.
 *
 * Nothing here is specific to profile pictures: pass a `resource` scope so the
 * same utility can serve profile pictures, medicines, products, and other images.
 */
import { apiFetch, getEndpoint } from "./api"

export const IMAGE_UPLOAD_MAX_BYTES = 5 * 1024 * 1024
export const IMAGE_UPLOAD_ACCEPT = "image/jpeg,image/png,image/webp"

export type UploadResource = "profile" | "medicine" | "product" | "general"

export const DEFAULT_UPLOAD_RESOURCE: UploadResource = "general"

export interface ImageUploadOptions {
  /** Cloudinary folder scope signed by the backend. */
  resource?: UploadResource
  onProgress?: (percent: number) => void
  /** Comma-separated MIME types the caller accepts. */
  accept?: string
  maxSizeBytes?: number
}

export interface CloudinaryImage {
  url: string
  publicId: string
  width?: number
  height?: number
  bytes?: number
  originalFilename?: string
}

export class CloudinaryUploadError extends Error {
  status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = "CloudinaryUploadError"
    this.status = status
  }
}

interface UploadSignatureResponse {
  uploadUrl: string
  cloudName: string
  apiKey: string
  timestamp: number
  signature: string
  resource: UploadResource
  params: Record<string, string>
}

export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const megabytes = bytes / (1024 * 1024)
    return `${Number.isInteger(megabytes) ? megabytes : megabytes.toFixed(1)} MB`
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/**
 * Client-side guard only. The backend signature also restricts Cloudinary to
 * the allowed image formats for the selected resource scope.
 */
export function validateImageFile(
  file: File,
  options: Pick<ImageUploadOptions, "accept" | "maxSizeBytes"> = {}
): string | null {
  if (!file) return "Select an image to upload."

  const acceptedTypes = (options.accept ?? IMAGE_UPLOAD_ACCEPT)
    .split(",")
    .map((type) => type.trim())
    .filter(Boolean)

  if (!acceptedTypes.includes(file.type)) {
    const labels = acceptedTypes
      .map((type) => type.replace("image/", "").toUpperCase())
      .join(", ")
    return `Unsupported image type. Choose ${labels}.`
  }

  const maxSizeBytes = options.maxSizeBytes ?? IMAGE_UPLOAD_MAX_BYTES
  if (file.size > maxSizeBytes) {
    return `Image must be ${formatFileSize(maxSizeBytes)} or smaller.`
  }

  return null
}

function parseResponse(raw: string): any {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function friendlyCloudinaryError(message: string): string {
  if (/invalid signature/i.test(message)) {
    return "Cloudinary rejected the upload signature. Check the backend Cloudinary credentials."
  }
  if (/unknown api key/i.test(message)) {
    return "Cloudinary rejected the API key. Check CLOUDINARY_API_KEY in the backend environment."
  }
  return message
}

function isSafeCloudinaryUrl(value: unknown): value is string {
  if (typeof value !== "string") return false
  try {
    const url = new URL(value)
    return url.protocol === "https:" && url.hostname === "api.cloudinary.com"
  } catch {
    return false
  }
}

/**
 * Requests a signed upload payload from the authenticated API. Only the
 * signature response contains the public API key; the API secret is never sent.
 */
async function requestUploadSignature(
  resource: UploadResource
): Promise<UploadSignatureResponse> {
  let response: Response

  try {
    response = await apiFetch(getEndpoint("/uploads/signature"), {
      method: "POST",
      body: JSON.stringify({ resource }),
    })
  } catch {
    throw new CloudinaryUploadError(
      "Network error while preparing the image upload. Check your connection and try again."
    )
  }

  const json = await response.json().catch(() => null)

  if (!response.ok) {
    throw new CloudinaryUploadError(
      json?.message || "Unable to prepare the image upload.",
      response.status
    )
  }

  const data = json?.data

  if (
    !data ||
    !isSafeCloudinaryUrl(data.uploadUrl) ||
    typeof data.apiKey !== "string" ||
    typeof data.timestamp !== "number" ||
    typeof data.signature !== "string" ||
    !data.params ||
    typeof data.params !== "object"
  ) {
    throw new CloudinaryUploadError(
      "The server returned an invalid upload signature. Please try again."
    )
  }

  return data as UploadSignatureResponse
}

/**
 * Uploads an image straight to Cloudinary with a backend-signed payload and
 * resolves with the secure delivery URL. XMLHttpRequest is used so the browser
 * exposes real upload progress without adding a dependency.
 */
export async function uploadImageToCloudinary(
  file: File,
  options: ImageUploadOptions = {}
): Promise<CloudinaryImage> {
  const validationError = validateImageFile(file, options)
  if (validationError) {
    throw new CloudinaryUploadError(validationError)
  }

  const signature = await requestUploadSignature(
    options.resource ?? DEFAULT_UPLOAD_RESOURCE
  )

  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open("POST", signature.uploadUrl)
    request.timeout = 120_000

    request.upload.onprogress = (event) => {
      if (!event.lengthComputable || !options.onProgress) return
      options.onProgress(
        Math.min(
          100,
          Math.max(0, Math.round((event.loaded / event.total) * 100))
        )
      )
    }

    request.onload = () => {
      const payload = parseResponse(request.responseText)

      if (request.status >= 200 && request.status < 300) {
        const url = payload?.secure_url
        if (typeof url !== "string" || url.length === 0) {
          reject(
            new CloudinaryUploadError(
              "Cloudinary did not return an image URL. Please try again."
            )
          )
          return
        }

        options.onProgress?.(100)
        resolve({
          url,
          publicId:
            typeof payload.public_id === "string" ? payload.public_id : "",
          width: typeof payload.width === "number" ? payload.width : undefined,
          height:
            typeof payload.height === "number" ? payload.height : undefined,
          bytes: typeof payload.bytes === "number" ? payload.bytes : undefined,
          originalFilename:
            typeof payload.original_filename === "string"
              ? payload.original_filename
              : undefined,
        })
        return
      }

      const rawMessage =
        payload?.error?.message ||
        `Cloudinary upload failed with status ${request.status}.`
      reject(
        new CloudinaryUploadError(
          friendlyCloudinaryError(rawMessage),
          request.status
        )
      )
    }

    request.onerror = () => {
      reject(
        new CloudinaryUploadError(
          "Network error while uploading the image. Check your connection and try again."
        )
      )
    }

    request.ontimeout = () => {
      reject(
        new CloudinaryUploadError(
          "The upload timed out. Please try again with a smaller image."
        )
      )
    }

    request.onabort = () => {
      reject(new CloudinaryUploadError("Image upload was cancelled."))
    }

    const body = new FormData()
    body.append("file", file)
    body.append("api_key", signature.apiKey)
    body.append("timestamp", String(signature.timestamp))
    body.append("signature", signature.signature)
    Object.entries(signature.params).forEach(([key, value]) => {
      body.append(key, value)
    })

    request.send(body)
  })
}
