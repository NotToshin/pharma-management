// The browser uses the document title as the suggested Save as PDF filename.
export function printInvoice(number?: string | null) {
  const title = document.title
  const safe = number?.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
  const restore = () => {
    window.removeEventListener("afterprint", restore)
    if (document.title === safe) document.title = title
  }
  if (safe) document.title = safe
  window.addEventListener("afterprint", restore, { once: true })
  try {
    window.print()
  } catch (error) {
    restore()
    throw error
  }
}
