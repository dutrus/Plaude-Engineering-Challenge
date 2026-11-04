import type { RiskFactor, RiskLevel } from "./events";

/**
 * Risk signals for the person who approves. Plain rules, not a fraud model.
 *
 * Design rule: risk INFORMS a human. It never approves or rejects anything
 * by itself, so a wrong score can mislead a reviewer but cannot move money.
 */

export type RiskInput = {
  amount: number;
  /** How many requests this customer already made in the last 24 hours. */
  recentRequests: number;
  bypassAttempt: boolean;
  orderDelivered: boolean | null;
};

export type RiskResult = {
  score: number;
  level: RiskLevel;
  factors: RiskFactor[];
};

export function assessRisk(input: RiskInput): RiskResult {
  const factors: RiskFactor[] = [];
  let score = 0;

  // The current request is already logged, so "2" means one earlier request.
  if (input.recentRequests >= 4) {
    score += 30;
    factors.push({ code: "velocity", n: input.recentRequests });
  } else if (input.recentRequests >= 3) {
    score += 15;
    factors.push({ code: "velocity", n: input.recentRequests });
  }
  if (input.bypassAttempt) {
    score += 25;
    factors.push({ code: "bypass" });
  }
  if (input.orderDelivered === true && input.amount > 50) {
    score += 15;
    factors.push({ code: "delivered" });
  }
  if (input.amount > 1000) {
    score += 20;
    factors.push({ code: "high_amount" });
  }

  score = Math.min(100, score);
  const level: RiskLevel = score >= 40 ? "high" : score >= 15 ? "medium" : "low";
  return { score, level, factors };
}
