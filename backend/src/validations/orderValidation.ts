import { territoryIdField } from "./territoryValidation";
import { z } from "zod";

const orderItemSchema = z.object({
  no: z.coerce.number().int().optional().default(1),
  description: z.string().min(1, "Description is required"),
  quantity: z.coerce.number().int().positive("Quantity must be positive"),
  // No selling-price source exists in the schema yet (InventoryBatch.unitPrice
  // is purchase cost and is never exposed to this form), so a zero/blank rate
  // must be rejected instead of silently creating a zero-value order line.
  unitCost: z.coerce.number().positive("Unit rate must be greater than zero"),
  total: z.coerce.number().min(0).optional().default(0),
});

export const createOrderSchema = z.object({
  body: z.object({
    orderNumber: z.string().optional().or(z.literal("")),
    orderDate: z.string().optional().or(z.literal("")),
    pharmacyName: z.string().min(1, "Pharmacy name is required"),
    contactNo: z.string().trim().min(1, "Contact number is required"),
    territoryId: territoryIdField,
    territory: z.string().optional().or(z.literal("")),
    assignedMio: z.string().optional().or(z.literal("")),
    itemsSummary: z.string().optional().or(z.literal("")),
    itemsDetail: z.array(orderItemSchema).optional().default([]),
    totalBoxes: z.coerce.number().int().min(0).optional(),
    orderValue: z.coerce.number().min(0).optional(),
    discount: z.coerce.number().min(0).optional(),
    discountAmount: z.coerce.number().min(0).optional(),
    discountPercent: z.coerce.number().min(0).optional(),
    comments: z.string().optional().or(z.literal("")),
    deliveryMethod: z.string().optional().default("Sales Representative"),
    status: z.string().optional().default("FEFO Allocated"),
    challanNumber: z.string().optional().or(z.literal("")),
    invoiceNumber: z.string().optional().or(z.literal("")),
    paymentTerms: z.string().trim().max(200).optional(),
  }),
});

export const updateOrderStatusSchema = z.object({
  body: z.object({
    status: z.string().min(1, "Status is required"),
  }),
  params: z.object({
    id: z.string().min(1, "Order ID is required"),
  }),
});

export const orderIdParamSchema = z.object({
  params: z.object({
    id: z.string().min(1, "Order ID is required"),
  }),
});

export const updateOrderInvoiceSchema = z.object({
  params: orderIdParamSchema.shape.params,
  body: z.object({
    orderDate: z.iso.date().optional(),
    territoryId: territoryIdField,
    territory: z.string().trim().min(1).max(200).optional(),
    assignedMio: z.string().trim().min(1).max(200).optional(),
    paymentTerms: z.string().trim().max(200).nullable().optional(),
    comments: z.string().trim().max(2000).optional(),
  }).strict().refine((value) => Object.keys(value).length > 0, "Provide invoice details to update"),
});

export const getOrdersQuerySchema = z.object({
  query: z
    .object({
      page: z.coerce.number().int().positive().optional(),
      limit: z
        .union([z.literal("all"), z.literal("-1"), z.coerce.number().int().min(0)])
        .optional(),
      sortBy: z.string().optional(),
      sortOrder: z.enum(["asc", "desc"]).optional(),
      search: z.string().optional(),
      searchTerm: z.string().optional(),
      status: z.string().optional(),
      territory: z.string().optional(),
    })
    .optional(),
});

export type UpdateOrderInvoiceInput = z.infer<typeof updateOrderInvoiceSchema>["body"];

export const updateOrderSchema = z.object({
  params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, "Invalid order ID") }),
  body: z.object({
    pharmacyName: z.string().trim().min(1).max(200),
    contactNo: z.string().trim().min(1, "Contact number is required"),
    territoryId: territoryIdField,
    territory: z.string().trim().min(1).max(200),
    assignedMio: z.string().trim().max(200),
    itemsDetail: z.array(orderItemSchema.extend({
      description: z.string().trim().min(1),
    })).min(1, "Add at least one product"),
    discountPercent: z.coerce.number().min(0).max(100).optional(),
    discountAmount: z.coerce.number().min(0).optional(),
    comments: z.string().trim().max(2000),
    deliveryMethod: z.enum(["Sales Representative", "Medical Information Officer", "Third Party Courier"]),
  }).strict().refine(
    (value) => (value.discountPercent === undefined) !== (value.discountAmount === undefined),
    "Choose either a discount percentage or a fixed discount amount, not both"
  ),
});

export type UpdateOrderInput = z.infer<typeof updateOrderSchema>["body"];

export type CreateOrderInput = z.infer<typeof createOrderSchema>["body"];
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>["body"];
export type GetOrdersQueryInput = z.infer<typeof getOrdersQuerySchema>["query"];
