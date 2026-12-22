import crypto from "crypto";

export function getWebhookSecret(): string | null {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret || secret.length < 8) return null;
  return secret;
}

export function computeWebhookSignature(rawBody: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifyWebhookSignature(
  rawBody: string,
  headerSignature: string | null,
  secret: string
): boolean {
  if (!headerSignature) return false;
  const cleaned = headerSignature.trim().replace(/^sha256=/i, "");
  if (!/^[0-9a-f]{64}$/i.test(cleaned)) return false;

  const expected = computeWebhookSignature(rawBody, secret);
  const providedBuf = Buffer.from(cleaned.toLowerCase(), "hex");
  const expectedBuf = Buffer.from(expected.toLowerCase(), "hex");
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}
