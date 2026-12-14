import { z } from "../zod"

export const employeeIdSchema = z
  .string()
  .trim()
  .regex(
    /^AKP-\d{4}-?\d{3,}$/,
    "Employee ID must use AKP-YYYYNNN format (for example, AKP-2026001)"
  )
