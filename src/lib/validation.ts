import { z } from "zod";

export function normalizeMobileNumber(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return digits.slice(1);
  }
  return digits;
}

export const leadSubmissionSchema = z.object({
  customerName: z
    .string()
    .trim()
    .min(2, "Customer name must be at least 2 characters.")
    .max(120, "Customer name must be 120 characters or fewer."),
  mobileNumber: z
    .string()
    .trim()
    .transform(normalizeMobileNumber)
    .refine(
      (val) => /^[0-9]{10,15}$/.test(val),
      "Enter a valid mobile number (10 to 15 digits)."
    ),
  city: z
    .string()
    .trim()
    .min(2, "City must be at least 2 characters.")
    .max(80, "City must be 80 characters or fewer."),
  serviceId: z
    .string()
    .trim()
    .min(1, "Please select a service."),
  description: z
    .string()
    .trim()
    .min(10, "Description must be at least 10 characters.")
    .max(2000, "Description must be 2000 characters or fewer."),
});

export const adminLoginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(1, "Password is required."),
});

export const subscribeSchema = z.object({
  providerId: z.string().trim().min(1, "Provider is required."),
  planName: z.string().trim().min(2).max(100).optional(),
  amountCents: z.number().int().positive().max(100_000_000).optional(),
  currency: z.string().trim().length(3).optional(),
  targetYear: z.number().int().min(2024).max(2100).optional(),
  targetMonth: z.number().int().min(1).max(12).optional(),
  isTestData: z.boolean().optional(),
});

export const webhookPayloadSchema = z.object({
  eventId: z.string().trim().min(1, "eventId is required.").max(200),
  eventType: z.enum(["payment.succeeded", "payment.failed"]),
  subscriptionId: z.string().trim().min(1, "subscriptionId is required."),
  paymentId: z.string().trim().min(1, "paymentId is required."),
  amountCents: z.number().int().positive().optional(),
  currency: z.string().trim().length(3).optional(),
  failureReason: z.string().trim().max(500).optional(),
  timestamp: z.string().optional(),
});

export const generateLeadsSchema = z.object({
  count: z.number().int().min(1).max(50),
  serviceCode: z.enum(["ALL", "SERVICE_1", "SERVICE_2", "SERVICE_3"]).default("ALL"),
  simulateNotificationFailure: z.boolean().optional().default(false),
});

export const toggleProviderSchema = z.object({
  isActive: z.boolean(),
});

export type LeadSubmissionInput = z.infer<typeof leadSubmissionSchema>;
