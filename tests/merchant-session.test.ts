import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMerchantSessionToken,
  MERCHANT_SESSION_TTL_SECONDS,
  verifyMerchantPin,
  verifyMerchantSessionToken,
} from "@/lib/merchant-session";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("merchant sessions", () => {
  it("authenticates a signed session for exactly its shop until expiry", () => {
    vi.stubEnv("MERCHANT_SESSION_SECRET", "test-only-signing-secret");
    const now = 1_800_000_000_000;
    const created = createMerchantSessionToken("shop-a", now);
    expect(created).not.toBeNull();
    expect(created?.expiresAt).toBe(Math.floor(now / 1000) + MERCHANT_SESSION_TTL_SECONDS);
    expect(verifyMerchantSessionToken(created?.token, now)?.shopId).toBe("shop-a");
    expect(verifyMerchantSessionToken(created?.token, now)?.shopId).not.toBe("shop-b");
    expect(verifyMerchantSessionToken(created?.token, now + MERCHANT_SESSION_TTL_SECONDS * 1000)).toBeNull();
  });

  it("rejects tampered sessions and missing production signing configuration", () => {
    vi.stubEnv("MERCHANT_SESSION_SECRET", "test-only-signing-secret");
    const created = createMerchantSessionToken("shop-a");
    expect(verifyMerchantSessionToken(`${created?.token}x`)).toBeNull();

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MERCHANT_SESSION_SECRET", "");
    expect(createMerchantSessionToken("shop-a")).toBeNull();
    expect(verifyMerchantSessionToken(created?.token)).toBeNull();
  });

  it("keeps the demo PIN development-only and compares configured hashes", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("MERCHANT_PIN_HASH", "");
    vi.stubEnv("MERCHANT_DEMO_PIN_HASH", "");
    expect(verifyMerchantPin("1234")).toBe(true);

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv(
      "MERCHANT_DEMO_PIN_HASH",
      "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4"
    );
    expect(verifyMerchantPin("1234")).toBe(false);
    vi.stubEnv(
      "MERCHANT_PIN_HASH",
      "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4"
    );
    expect(verifyMerchantPin("1234")).toBe(true);
    expect(verifyMerchantPin("9999")).toBe(false);
  });
});
