import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Everything Slack. Optional: if the env vars are missing the agent still
 * works and the approval card shows up in the app only.
 */

export function slackConfigured(): boolean {
  return Boolean(process.env.SLACK_BOT_TOKEN && process.env.SLACK_CHANNEL_ID);
}

/**
 * Slack signs every request: HMAC-SHA256 of "v0:<timestamp>:<raw body>".
 * Reject anything older than 5 minutes so a captured request cannot be replayed.
 */
export function verifySlackSignature(
  rawBody: string,
  timestamp: string | null,
  signature: string | null,
  secret: string | undefined,
  nowMs = Date.now(),
): boolean {
  if (!secret || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > 60 * 5) return false;
  const expected =
    "v0=" +
    createHmac("sha256", secret).update(`v0:${timestamp}:${rawBody}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Only these Slack user ids can approve. Comma separated, empty = nobody. */
export function isAuthorizedApprover(userId: string): boolean {
  const allowed = (process.env.SLACK_APPROVER_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return allowed.includes(userId);
}

type Block = Record<string, unknown>;

const RISK_LABEL: Record<string, (n?: number) => string> = {
  velocity: (n) => `${n} requests from this customer in 24h`,
  bypass: () => "asked to skip the approval",
  delivered: () => "order shows as delivered",
  high_amount: () => "very high amount",
};

export function approvalBlocks(input: {
  token: string;
  amount: number | null;
  orderId: string | null;
  reason: "over_limit" | "ambiguous";
  question?: string;
  step?: number;
  of?: number;
  escalated?: boolean;
  risk?: { score: number; level: string; factors: { code: string; n?: number }[] };
}): Block[] {
  const title = input.escalated
    ? ":rotating_light: *ESCALATED: nobody has answered yet*"
    : input.reason === "over_limit"
      ? ":warning: *Refund needs approval*"
      : ":question: *A customer request needs a person*";
  const fields = [
    `*Amount*\n${input.amount === null ? "not stated" : "$" + input.amount.toFixed(2)}`,
    `*Order*\n${input.orderId ? "#" + input.orderId : "not stated"}`,
  ];
  if (input.of && input.of > 1) {
    fields.push(`*Approval*\n${input.step} of ${input.of} (two different people)`);
  }
  const blocks: Block[] = [
    { type: "section", text: { type: "mrkdwn", text: title } },
    { type: "section", fields: fields.map((text) => ({ type: "mrkdwn", text })) },
  ];
  if (input.risk) {
    const why = input.risk.factors.length
      ? input.risk.factors.map((f) => RISK_LABEL[f.code]?.(f.n) ?? f.code).join(", ")
      : "no flags";
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Risk signals* ${input.risk.level.toUpperCase()} (${input.risk.score}/100)\n${why}. Rules, not a verdict: you decide.`,
      },
    });
  }
  if (input.question) {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: `*Why*\n${input.question}` },
    });
  }
  blocks.push({
    type: "actions",
    block_id: "approval",
    elements: [
      {
        type: "button",
        action_id: "approve",
        text: { type: "plain_text", text: "Approve" },
        style: "primary",
        value: input.token,
      },
      {
        type: "button",
        action_id: "reject",
        text: { type: "plain_text", text: "Reject" },
        style: "danger",
        value: input.token,
      },
    ],
  });
  return blocks;
}

async function slackApi(method: string, body: Record<string, unknown>) {
  const res = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`,
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as { ok: boolean; error?: string; ts?: string; channel?: string };
  if (!data.ok) throw new Error(`slack_${method}_${data.error ?? "failed"}`);
  return data;
}

export async function postApproval(input: Parameters<typeof approvalBlocks>[0]) {
  const data = await slackApi("chat.postMessage", {
    channel: process.env.SLACK_CHANNEL_ID,
    text: "Refund Desk: a person needs to decide",
    blocks: approvalBlocks(input),
  });
  return { channel: data.channel as string, ts: data.ts as string };
}

export async function closeApprovalMessage(
  ref: { channel: string; ts: string },
  text: string,
) {
  await slackApi("chat.update", {
    channel: ref.channel,
    ts: ref.ts,
    text,
    blocks: [{ type: "section", text: { type: "mrkdwn", text } }],
  });
}
