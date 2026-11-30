"use client"

import * as React from "react"
import { Camera, Image as ImageIcon, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import {
  IMAGE_UPLOAD_ACCEPT,
  IMAGE_UPLOAD_MAX_BYTES,
  formatFileSize,
  uploadImageToCloudinary,
  validateImageFile,
  type UploadResource,
} from "@/lib/cloudinary"
import { cn } from "@/lib/utils"

type UploadStatus = "idle" | "uploading" | "saving"
type PreviewVariant = "avatar" | "cover"

interface ImageUploaderProps {
  /** Current persisted image URL, or the form draft value. */
  value?: string | null
  /** Used for image alt text and avatar fallback initials. */
  name?: string
  /**
   * Called with the Cloudinary secure URL after upload. Return a promise when
   * the caller persists immediately; the uploader then shows a saving state.
   * Omit a return value when the URL is stored in form state and saved later.
   */
  onUploaded: (url: string) => void | Promise<void>
  /** Reports whether an upload/save is running, so the owning form can disable submit. */
  onBusyChange?: (busy: boolean) => void
  variant?: PreviewVariant
  /** Cloudinary folder scope signed by the backend. */
  resource?: UploadResource
  disabled?: boolean
  className?: string
  previewClassName?: string
  buttonLabel?: string
  changeButtonLabel?: string
  uploadingMessage?: string
  savingMessage?: string
  successMessage?: string
  description?: string
  accept?: string
  maxSizeBytes?: number
  validateFile?: (file: File) => string | null
}

function initialsFor(name: string): string {
  return name.trim().slice(0, 2).toUpperCase() || "IMG"
}

function acceptedTypeLabels(accept: string): string {
  return accept
    .split(",")
    .map((type) => type.trim().replace("image/", "").toUpperCase())
    .filter(Boolean)
    .join(", ")
}

export function ImageUploader({
  value,
  name = "",
  onUploaded,
  onBusyChange,
  variant = "avatar",
  resource = "general",
  disabled = false,
  className,
  previewClassName,
  buttonLabel = "Upload image",
  changeButtonLabel = "Change image",
  uploadingMessage = "Uploading image...",
  savingMessage = "Saving image...",
  successMessage = "Image uploaded",
  description,
  accept = IMAGE_UPLOAD_ACCEPT,
  maxSizeBytes = IMAGE_UPLOAD_MAX_BYTES,
  validateFile,
}: ImageUploaderProps) {
  const [previewUrl, setPreviewUrl] = React.useState(value ?? "")
  const [status, setStatus] = React.useState<UploadStatus>("idle")
  const [progress, setProgress] = React.useState(0)
  const [error, setError] = React.useState("")
  const inputRef = React.useRef<HTMLInputElement>(null)
  const objectUrlRef = React.useRef<string | null>(null)
  const persistedUrlRef = React.useRef(value ?? "")
  const onBusyChangeRef = React.useRef(onBusyChange)
  const toastId = React.useId()

  const isBusy = status !== "idle"
  const isAvatar = variant === "avatar"
  const descriptionText =
    description ??
    `${acceptedTypeLabels(accept)} · max ${formatFileSize(maxSizeBytes)}`

  React.useEffect(() => {
    onBusyChangeRef.current = onBusyChange
  }, [onBusyChange])

  React.useEffect(() => {
    persistedUrlRef.current = value ?? ""
    if (!isBusy) {
      setPreviewUrl(value ?? "")
    }
  }, [value, isBusy])

  React.useEffect(() => {
    onBusyChangeRef.current?.(isBusy)
    return () => onBusyChangeRef.current?.(false)
  }, [isBusy])

  React.useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
    }
  }, [])

  const releaseObjectUrl = () => {
    if (!objectUrlRef.current) return
    URL.revokeObjectURL(objectUrlRef.current)
    objectUrlRef.current = null
  }

  const showError = (message: string) => {
    setError(message)
    toast.error(message, { id: toastId })
  }

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0]
    // Clear immediately so choosing the same file again still fires a change.
    event.target.value = ""

    if (!file || isBusy) return

    setError("")
    const validationError = validateFile
      ? validateFile(file)
      : validateImageFile(file, { accept, maxSizeBytes })
    if (validationError) {
      showError(validationError)
      return
    }

    releaseObjectUrl()
    const localPreview = URL.createObjectURL(file)
    objectUrlRef.current = localPreview
    setPreviewUrl(localPreview)
    setProgress(0)
    setStatus("uploading")
    toast.loading(uploadingMessage, { id: toastId })

    try {
      const uploaded = await uploadImageToCloudinary(file, {
        accept,
        maxSizeBytes,
        resource,
        onProgress: (percent) => {
          setProgress(percent)
          toast.loading(`${uploadingMessage} ${percent}%`, { id: toastId })
        },
      })

      const pending = onUploaded(uploaded.url)
      if (pending) {
        setStatus("saving")
        toast.loading(savingMessage, { id: toastId })
        await pending
      }

      releaseObjectUrl()
      setPreviewUrl(uploaded.url)
      setProgress(100)
      toast.success(successMessage, { id: toastId })
    } catch (uploadError) {
      releaseObjectUrl()
      setPreviewUrl(persistedUrlRef.current)
      const message =
        uploadError instanceof Error
          ? uploadError.message
          : "Unable to upload the image."
      setError(message)
      toast.error(message, { id: toastId })
    } finally {
      setStatus("idle")
      setProgress(0)
    }
  }

  const buttonText =
    status === "uploading"
      ? "Uploading..."
      : status === "saving"
        ? "Saving..."
        : previewUrl
          ? changeButtonLabel
          : buttonLabel

  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 py-2",
        className
      )}
    >
      <div className={cn("relative", !isAvatar && "w-full")}>
        {isAvatar ? (
          <Avatar
            className={cn(
              "h-20 w-20 rounded-2xl border-2 border-slate-200 shadow-sm",
              previewClassName
            )}
          >
            {previewUrl ? (
              <AvatarImage src={previewUrl} alt={name || "Image preview"} />
            ) : null}
            <AvatarFallback className="rounded-2xl bg-indigo-600 text-xl font-bold text-white">
              {initialsFor(name)}
            </AvatarFallback>
          </Avatar>
        ) : (
          <div
            className={cn(
              "flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50",
              previewClassName
            )}
          >
            {previewUrl ? (
              <img
                src={previewUrl}
                alt={name || "Image preview"}
                className="h-full w-full object-cover"
              />
            ) : (
              <ImageIcon
                className="h-8 w-8 text-slate-300"
                aria-hidden="true"
              />
            )}
          </div>
        )}

        {isBusy ? (
          <div
            className={cn(
              "absolute inset-0 flex items-center justify-center bg-slate-900/50",
              isAvatar ? "rounded-2xl" : "rounded-xl"
            )}
          >
            <Loader2
              className="h-6 w-6 animate-spin text-white"
              aria-hidden="true"
            />
          </div>
        ) : null}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={accept}
        onChange={handleFileChange}
        disabled={disabled || isBusy}
        className="hidden"
        aria-label="Choose an image"
      />

      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => inputRef.current?.click()}
        disabled={disabled || isBusy}
        className="h-7 gap-1.5 border-slate-200 bg-white px-3 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
      >
        {isBusy ? (
          <Loader2
            className="h-3.5 w-3.5 animate-spin text-slate-500"
            aria-hidden="true"
          />
        ) : (
          <Camera className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
        )}
        <span>{buttonText}</span>
      </Button>

      <div
        className="min-h-4 w-full max-w-[260px] text-center"
        aria-live="polite"
      >
        {status === "uploading" ? (
          <div className="space-y-1">
            <Progress
              value={progress}
              className="h-1 bg-slate-100"
              aria-label="Image upload progress"
            />
            <p className="text-[10px] font-medium text-slate-500">
              {progress}% uploaded
            </p>
          </div>
        ) : status === "saving" ? (
          <p className="text-[10px] font-medium text-slate-500">
            Saving changes...
          </p>
        ) : error ? (
          <p className="text-[10px] font-medium text-rose-600" role="alert">
            {error}
          </p>
        ) : (
          <p className="text-[10px] text-slate-400">{descriptionText}</p>
        )}
      </div>
    </div>
  )
}
