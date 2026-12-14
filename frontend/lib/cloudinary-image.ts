/**
 * Cloudinary delivery helper for small avatar renders.
 *
 * Uploaded URLs are stored untransformed (original file). Inserting a
 * width/height + auto format/quality transformation after `/image/upload/`
 * prevents a 32px avatar from downloading a multi-megabyte original. URLs that
 * are not Cloudinary image URLs pass through untouched.
 */
export function avatarImageUrl(
  src?: string | null,
  size = 96,
  options: { face?: boolean } = {}
): string {
  if (!src) return ""
  const marker = "/image/upload/"
  const index = src.indexOf(marker)
  if (index === -1) return src

  const rest = src.slice(index + marker.length)
  // Respect URLs that already carry a transformation segment.
  if (/^(?:a_|ar_|b_|bo_|c_|co_|d_|dpr_|e_|f_|fl_|g_|h_|q_|r_|t_|w_|x_|y_|z_)/.test(rest)) {
    return src
  }

  const gravity = options.face === false ? "c_fill" : "c_fill,g_face"
  const transform = `w_${size},h_${size},${gravity},q_auto,f_auto/`
  return src.slice(0, index + marker.length) + transform + rest
}
