import type { Metadata } from "next"

export const metadata: Metadata = {
  title: "Expenses | AK Pharma",
}

export default function PaymentsLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return children
}
