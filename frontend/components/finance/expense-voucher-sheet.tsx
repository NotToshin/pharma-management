"use client"

import * as React from "react"
import {
  formatInvoiceDate,
  numberToWordsBDT,
} from "@/components/logistics/order-invoice"

export interface ExpenseVoucherSheetLine {
  itemName: string
  quantity: number
  unitCostBDT?: number | null
  lineTotalBDT?: number | null
}

export interface ExpenseVoucherSheetRecord {
  voucherNo: string
  paymentDate: string
  payeeName: string
  payeeType?: string | null
  poNumber?: string | null
  category: string
  fundingSource?: string | null
  sourceDetail?: string | null
  paymentMethod?: string | null
  chequeNumber?: string | null
  grossAmount?: number | null
  tdsAmount?: number | null
  vdsAmount?: number | null
  amount: number
  status: string
  notes?: string | null
  preparedBy?: string | null
  approvedBy?: string | null
  disbursedBy?: string | null
}

const currency = (value: number) =>
  `৳${Number(value || 0).toLocaleString("en-IN")}`

export function ExpenseVoucherSheet({
  record,
  particulars,
  copyLabel = "EXPENSE",
  logoSrc = "/horizontal-logo-motto.svg",
  showSettlementDetails = false,
}: {
  record: ExpenseVoucherSheetRecord
  particulars: ExpenseVoucherSheetLine[]
  copyLabel?: string
  logoSrc?: string
  showSettlementDetails?: boolean
}) {
  const net = Number(record.amount) || 0
  const gross = Number(record.grossAmount ?? record.amount) || 0
  const tds = Number(record.tdsAmount) || 0
  const vds = Number(record.vdsAmount) || 0
  const statusLabel = record.status === "Disbursed" ? "Posted" : record.status
  const hasSettlement =
    Boolean(record.sourceDetail) &&
    record.sourceDetail !== "Pending settlement"
  const labelClass =
    copyLabel.length > 8
      ? "text-2xl tracking-[0.14em]"
      : "text-3xl tracking-[0.22em]"
  const summaryRows = [
    { label: "GROSS EXPENSE :", value: gross, prefix: "", final: false },
    { label: "TDS WITHHELD :", value: tds, prefix: "- ", final: false },
    { label: "VDS WITHHELD :", value: vds, prefix: "- ", final: false },
    { label: "NET EXPENSE :", value: net, prefix: "", final: true },
  ]

  return (
    <div className="w-full bg-white text-black font-sans text-xs selection:bg-none print:p-0">
      {/* 1. Header: Logo + Contact (left) and EXPENSE / OFFICE COPY box (right) */}
      <div className="flex items-start justify-between">
        <div className="flex flex-col items-start max-w-[340px]">
          <img
            src={logoSrc}
            alt="AK Pharma"
            className="h-[74px] w-auto max-w-full object-contain object-left"
          />
          <div className="mt-1 text-[11px] leading-[1.35] text-black font-normal">
            <p>Dhaka, Bangladesh</p>
            <p>Phone: +8801712-611071, +8801798-112763</p>
            <p>Email: akpharmabd@gmail.com</p>
          </div>
        </div>

        <div className="bg-black text-white px-8 py-3.5 flex items-center justify-center min-w-[210px] h-[68px]">
          <span
            className={`whitespace-nowrap font-extrabold uppercase text-white font-sans select-none ${labelClass}`}
          >
            {copyLabel}
          </span>
        </div>
      </div>

      {/* 2. Payee and voucher details */}
      <div className="mt-6 grid grid-cols-2 gap-4">
        <div className="border border-black">
          <div className="bg-black text-white font-bold text-xs px-2.5 py-1 tracking-wider uppercase">
            PAYEE / BENEFICIARY:
          </div>
          <div className="p-2.5 text-xs text-black space-y-1">
            <p>
              <span className="font-normal">Payee Name: </span>
              <span className="font-semibold">{record.payeeName}</span>
            </p>
            <p>
              <span className="font-normal">Category: </span>
              <span className="font-semibold">{record.category}</span>
            </p>
            <p>
              <span className="font-normal">Classification: </span>
              <span className="font-semibold">
                {record.payeeType || "Vendor / General"}
              </span>
            </p>
            {record.poNumber && (
              <p>
                <span className="font-normal">PO Reference: </span>
                <span className="font-semibold">{record.poNumber}</span>
              </p>
            )}
          </div>
        </div>

        <div className="border border-black">
          <div className="bg-black text-white font-bold text-xs px-2.5 py-1 tracking-wider uppercase">
            VOUCHER NO: {record.voucherNo}
          </div>
          <div className="p-2.5 text-xs text-black space-y-1">
            <p>
              <span className="font-normal">Date: </span>
              <span className="font-semibold">
                {formatInvoiceDate(record.paymentDate)}
              </span>
            </p>
            <p>
              <span className="font-normal">Status: </span>
              <span className="font-semibold">{statusLabel}</span>
            </p>
            <p>
              <span className="font-normal">Prepared By: </span>
              <span className="font-semibold">
                {record.preparedBy || "Not recorded"}
              </span>
            </p>
          </div>
        </div>
      </div>

      {/* 3. Expense particulars table */}
      <table className="w-full border-collapse border border-black mt-6 text-xs text-black">
        <thead className="bg-black text-white font-bold text-xs uppercase">
          <tr>
            <th className="w-12 py-1.5 px-2 text-center border-r border-neutral-700">
              SL
            </th>
            <th className="py-1.5 px-3 text-left border-r border-neutral-700">
              Expense Particulars
            </th>
            <th className="w-20 py-1.5 px-2 text-center border-r border-neutral-700">
              Qty
            </th>
            <th className="w-28 py-1.5 px-3 text-right border-r border-neutral-700">
              Unit Cost
            </th>
            <th className="w-32 py-1.5 px-3 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {particulars.length > 0 ? (
            particulars.map((row, idx) => {
              const unitCost =
                row.unitCostBDT != null ? Number(row.unitCostBDT) : null
              const lineAmount =
                row.lineTotalBDT != null
                  ? Number(row.lineTotalBDT)
                  : unitCost != null
                    ? unitCost * (Number(row.quantity) || 0)
                    : null

              return (
                <tr key={idx} className="border-b border-black h-7">
                  <td className="py-1 px-2 text-center border-r border-black font-mono font-medium">
                    {idx + 1}
                  </td>
                  <td className="py-1 px-3 text-left border-r border-black font-semibold">
                    {row.itemName}
                  </td>
                  <td className="py-1 px-2 text-center border-r border-black font-mono font-medium">
                    {row.quantity}
                  </td>
                  <td className="py-1 px-3 text-right border-r border-black font-mono">
                    {unitCost != null ? currency(unitCost) : "—"}
                  </td>
                  <td className="py-1 px-3 text-right font-mono font-semibold">
                    {lineAmount != null ? currency(lineAmount) : "—"}
                  </td>
                </tr>
              )
            })
          ) : (
            <tr className="h-7">
              <td className="py-1 px-2 text-center border-r border-black font-mono font-medium">
                1
              </td>
              <td className="py-1 px-3 text-left border-r border-black font-semibold">
                General operating expenditure for {record.payeeName}
              </td>
              <td className="py-1 px-2 text-center border-r border-black font-mono font-medium">
                —
              </td>
              <td className="py-1 px-3 text-right border-r border-black font-mono">
                —
              </td>
              <td className="py-1 px-3 text-right font-mono font-semibold">
                {currency(gross)}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {/* 4. Financial summary */}
      <div className="flex items-stretch border border-black border-t-0">
        <div className="flex-1 p-3 flex flex-col justify-between">
          <div className="text-xs text-black">
            <span className="font-semibold">Amount in Words: </span>
            <span className="font-medium underline decoration-black decoration-1 underline-offset-4">
              {numberToWordsBDT(net)}
            </span>
          </div>
        </div>

        <div className="w-72 border-l border-black">
          {summaryRows.map((row) => (
            <div
              key={row.label}
              className={`flex text-xs ${
                row.final ? "" : "border-b border-black"
              }`}
            >
              <div className="w-32 bg-black text-white font-bold py-1.5 px-3 flex items-center">
                {row.label}
              </div>
              <div
                className={`flex-1 py-1.5 px-3 text-right font-mono text-black ${
                  row.final ? "text-sm font-bold" : "font-semibold"
                }`}
              >
                {row.prefix}
                {currency(row.value)}
              </div>
            </div>
          ))}
        </div>
      </div>

      {record.notes?.trim() && (
        <p className="mt-4 whitespace-pre-wrap text-xs">
          <span className="font-semibold">Notes: </span>
          {record.notes}
        </p>
      )}

      {/* 5. Settlement details (administrators only) */}
      {showSettlementDetails && (
        <div className="mt-6 border border-black">
          <div className="bg-black text-white font-bold text-xs px-2.5 py-1 tracking-wider uppercase">
            PAYMENT &amp; SETTLEMENT DETAILS:
          </div>
          <div className="p-3 text-xs text-black space-y-1">
            {hasSettlement ? (
              <>
                <p>
                  <span className="font-semibold">Funding Account / Source: </span>
                  {record.sourceDetail} ({record.fundingSource || "Unassigned"})
                </p>
                <p>
                  <span className="font-semibold">Expense Method: </span>
                  {record.paymentMethod || "Cash"}
                </p>
                {record.chequeNumber && (
                  <p>
                    <span className="font-semibold">
                      Cheque / Bank Advice Reference:{" "}
                    </span>
                    {record.chequeNumber}
                  </p>
                )}
              </>
            ) : (
              <p>
                <span className="font-semibold">Settlement: </span>
                {record.status === "Disbursed"
                  ? "Account details not recorded"
                  : "Awaiting administrator settlement"}
              </p>
            )}
          </div>
        </div>
      )}

      {/* 6. Signatures */}
      <div className="mt-14 pb-4 grid grid-cols-3 gap-8 text-center text-xs text-black">
        <div>
          <div className="w-40 mx-auto border-t border-black mb-1.5" />
          <strong className="block font-semibold text-black">
            {record.preparedBy || "—"}
          </strong>
          <span className="text-[10px] text-black/70">
            Prepared By (Maker)
          </span>
        </div>
        <div>
          <div className="w-40 mx-auto border-t border-black mb-1.5" />
          <strong className="block font-semibold text-black">
            {record.approvedBy || "—"}
          </strong>
          <span className="text-[10px] text-black/70">Approved By</span>
        </div>
        <div>
          <div className="w-40 mx-auto border-t border-black mb-1.5" />
          <strong className="block font-semibold text-black">
            {record.disbursedBy || "—"}
          </strong>
          <span className="text-[10px] text-black/70">Posted By</span>
        </div>
      </div>
    </div>
  )
}
