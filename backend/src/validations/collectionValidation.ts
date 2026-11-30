import { z } from "zod";

export const settleBulkCollectionSchema = z.object({
  body: z.object({
    collectionIds: z.array(z.string()).min(1, "At least one collection ID is required"),
    destinationType: z.enum(["Cash Drawer", "Bank Account"]),
    destinationName: z.string().min(1, "Destination name is required"),
    financialAccountId: z.string().optional().nullable(),
    paymentMethod: z.string().optional(),
    clearedBy: z.string().optional().nullable(),
    notes: z.string().optional(),
  }),
});

export const collectionIdParamSchema = z.object({
  params: z.object({
    id: z.string().min(1, "Collection ID is required"),
  }),
});

export const updateCollectionSchema = z.object({
  params: z.object({
    id: z.string().min(1, "Collection ID is required"),
  }),
  body: z.object({
    invoiceNo: z.string().trim().min(1, "Invoice number is required").optional(),
    chemistName: z.string().trim().min(1, "Client name is required").optional(),
    territory: z.string().trim().min(1, "Territory is required").optional(),
    territoryId: z.string().nullable().optional(),
    salesRepName: z.string().trim().min(1, "Sales representative is required").optional(),
    totalInvoiceAmount: z.coerce.number().positive("Invoice amount must be greater than zero").optional(),
    collectionDate: z.string().trim().min(1, "Collection date is required").optional(),
    notes: z.string().optional().or(z.literal("")),
  }),
});

export type UpdateCollectionInput = z.infer<typeof updateCollectionSchema>["body"];

export const queryCollectionSchema = z.object({
  query: z.object({
    page: z.string().optional(),
    limit: z.string().optional(),
    search: z.string().optional(),
    status: z.string().optional(),
    territory: z.string().optional(),
    paymentMethod: z.string().optional(),
    salesRep: z.string().optional(),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
    tab: z.string().optional(),
    sortBy: z
      .enum(["createdAt", "collectionDate", "receiptNo", "invoiceNo", "chemistName", "totalInvoiceAmount", "amountCollected", "status"])
      .optional(),
    sortOrder: z.enum(["asc", "desc"]).optional(),
  }),
});

export type SettleBulkCollectionInput = z.infer<typeof settleBulkCollectionSchema>["body"];
export type QueryCollectionInput = z.infer<typeof queryCollectionSchema>["query"];
