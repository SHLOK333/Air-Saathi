import { createHash, createHmac, timingSafeEqual } from "crypto";

export const MERCHANT_SESSION_COOKIE = "air_saathi_merchant_session";
export const MERCHANT_SESSION_TTL_SECONDS = 4 * 60 * 60;

export interface MerchantSession {
  shopId: string;
  expiresAt: number;
}

function getSigningSecret(): string | null {
  if (process.env.MERCHANT_SESSION_SECRET) {
    if (
      process.env.NODE_ENV === "production" &&
      Buffer.byteLength(process.env.MERCHANT_SESSION_SECRET) < 32
    ) {
      return null;
    }
    return process.env.MERCHANT_SESSION_SECRET;
  }
  return process.env.NODE_ENV === "development"
    ? "air-saathi-development-session-secret"
    : null;
}

function sign(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(payload).digest();
}

export function createMerchantSessionToken(
  shopId: string,
  nowMs = Date.now()
): { token: string; expiresAt: number } | null {
  const secret = getSigningSecret();
  if (!secret || !shopId) return null;

  const expiresAt = Math.floor(nowMs / 1000) + MERCHANT_SESSION_TTL_SECONDS;
  const payload = Buffer.from(JSON.stringify({ shopId, expiresAt })).toString("base64url");
  const signature = sign(payload, secret).toString("base64url");
  return { token: `${payload}.${signature}`, expiresAt };
}

export function verifyMerchantSessionToken(
  token: string | undefined,
  nowMs = Date.now()
): MerchantSession | null {
  const secret = getSigningSecret();
  if (!secret || !token || token.length > 2048) return null;

  const [payload, encodedSignature, ...extra] = token.split(".");
  if (!payload || !encodedSignature || extra.length > 0) return null;

  try {
    const actualSignature = Buffer.from(encodedSignature, "base64url");
    const expectedSignature = sign(payload, secret);
    if (
      actualSignature.length !== expectedSignature.length ||
      !timingSafeEqual(actualSignature, expectedSignature)
    ) {
      return null;
    }

    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<MerchantSession>;
    if (
      typeof session.shopId !== "string" ||
      !session.shopId ||
      typeof session.expiresAt !== "number" ||
      !Number.isInteger(session.expiresAt) ||
      session.expiresAt <= Math.floor(nowMs / 1000)
    ) {
      return null;
    }
    return { shopId: session.shopId, expiresAt: session.expiresAt };
  } catch {
    return null;
  }
}

export function verifyMerchantPin(pin: string): boolean {
  const configuredHash =
    process.env.MERCHANT_PIN_HASH ||
    (process.env.NODE_ENV === "development" ? process.env.MERCHANT_DEMO_PIN_HASH : "");
  const expectedHash =
    configuredHash ||
    (process.env.NODE_ENV === "development"
      ? "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4"
      : "");
  if (!/^[a-f0-9]{64}$/i.test(expectedHash)) return false;

  const actualHash = createHash("sha256").update(pin.trim()).digest();
  const expected = Buffer.from(expectedHash, "hex");
  return actualHash.length === expected.length && timingSafeEqual(actualHash, expected);
}
