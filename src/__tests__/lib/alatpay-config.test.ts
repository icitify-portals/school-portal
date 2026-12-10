import { describe, expect, it } from "vitest";
import {
  ALATPAY_PUBLIC_ACCOUNTS,
  getAlatpayBusinessIdByAccountName,
  resolveAlatpayPublicCredentials,
} from "@/lib/alatpay-config";

describe("alatpay-config", () => {
  it("always prefers the canonical rotated key for FSS TECH STUDIO 1 over a mismatched or stale DB publicKey", () => {
    const withMainKey = resolveAlatpayPublicCredentials(
      ALATPAY_PUBLIC_ACCOUNTS.STUDIO_1.businessId,
      ALATPAY_PUBLIC_ACCOUNTS.MAIN.publicKey
    );
    expect(withMainKey.businessId).toBe(ALATPAY_PUBLIC_ACCOUNTS.STUDIO_1.businessId);
    expect(withMainKey.apiKey).toBe(ALATPAY_PUBLIC_ACCOUNTS.STUDIO_1.publicKey);

    const withStaleKey = resolveAlatpayPublicCredentials(
      ALATPAY_PUBLIC_ACCOUNTS.STUDIO_1.businessId,
      "unlisted_stale_db_public_key_999999"
    );
    expect(withStaleKey.apiKey).toBe(ALATPAY_PUBLIC_ACCOUNTS.STUDIO_1.publicKey);
  });

  it("maps FSS TECH STUDIO 1 account names to STUDIO_1 businessId", () => {
    expect(getAlatpayBusinessIdByAccountName("FSS TECH STUDIO 1")).toBe(
      ALATPAY_PUBLIC_ACCOUNTS.STUDIO_1.businessId
    );
    expect(getAlatpayBusinessIdByAccountName("Admission Form Revenue")).toBe(
      ALATPAY_PUBLIC_ACCOUNTS.STUDIO_1.businessId
    );
  });
});
