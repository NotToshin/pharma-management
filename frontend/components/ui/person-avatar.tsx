"use client"

import * as React from "react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { avatarImageUrl } from "@/lib/cloudinary-image"
import { cn } from "cn"

export function avatarInitials(name?: string | null) {
  const cleaned = (name || "").trim()
  if (!cleaned) return "?"
  return cleaned.slice(0, 2).toUpperCase()
}

/**
 * Shared identity avatar for operators and staff. Renders the Cloudinary
 * profile picture when one exists and initials otherwise. Radix keeps the
 * fallback visible until the image loads, and also when the URL fails.
 */
export function PersonAvatar({
  src,
  name,
  fallback,
  imageClassName,
  fallbackClassName,
  ...props
}: React.ComponentProps<typeof Avatar> & {
  src?: string | null
  name?: string | null
  fallback?: React.ReactNode
  imageClassName?: string
  fallbackClassName?: string
}) {
  return (
    <Avatar {...props}>
      {src ? (
        <AvatarImage
          src={avatarImageUrl(src, 96)}
          alt={name ? `${name} profile picture` : "Profile picture"}
          className={imageClassName}
        />
      ) : null}
      <AvatarFallback className={cn(fallbackClassName)}>
        {fallback ?? avatarInitials(name)}
      </AvatarFallback>
    </Avatar>
  )
}
