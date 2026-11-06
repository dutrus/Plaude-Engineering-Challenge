import { z } from "zod";

/**
 * What the model may pass to each tool. The SDK checks these before a tool
 * runs, so the tools never see a huge string, a word where an order number
 * goes, or an absurd amount. The tools still re-check what matters for money.
 */

/** 3 to 8 ASCII digits, optionally with "#" and spaces, which the tools strip. */
const orderId = z
  .string()
  .max(20)
  .regex(/^\s*#?[0-9]{3,8}\s*$/, "3 to 8 ASCII digits")
  .describe("Order number, ASCII digits only (0-9)");

export const lookupOrderInput = z.object({ orderId });

export const issueRefundInput = z.object({
  orderId,
  amount: z.number().positive().max(100_000).describe("Amount in USD, at most 2 decimals"),
});

export const requestHumanInputInput = z.object({
  question: z.string().min(1).max(500).describe("What the teammate needs to know, in English"),
});
