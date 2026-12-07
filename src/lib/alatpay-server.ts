import { ALATPAY_PUBLIC_ACCOUNTS } from "./alatpay-config";

export const ALATPAY_SECRET_KEYS = {
    MAIN: process.env.ALATPAY_SECRET_KEY_MAIN || "9d1291db25c14a2ebf98a26eb77504cc",
    STUDIO_1: process.env.ALATPAY_SECRET_KEY_1 || "e953e11d77f846b6aef82bdead81632e",
    CERT: process.env.ALATPAY_SECRET_KEY_CERT || "a7ec45eaf7794660b4e93ee3be4e6618",
    ICT: process.env.ALATPAY_SECRET_KEY_ICT || "84906058329b463ab53e525ef46da903",
    ELEARNING: process.env.ALATPAY_SECRET_KEY_ELEARNING || "37923e8495654ee8aefd14c7df6a63a7",
} as const;

const SECRET_KEY_BY_BUSINESS_ID: Record<string, string> = {
    [ALATPAY_PUBLIC_ACCOUNTS.MAIN.businessId.toLowerCase()]: ALATPAY_SECRET_KEYS.MAIN,
    [ALATPAY_PUBLIC_ACCOUNTS.STUDIO_1.businessId.toLowerCase()]: ALATPAY_SECRET_KEYS.STUDIO_1,
    [ALATPAY_PUBLIC_ACCOUNTS.CERT.businessId.toLowerCase()]: ALATPAY_SECRET_KEYS.CERT,
    [ALATPAY_PUBLIC_ACCOUNTS.ICT.businessId.toLowerCase()]: ALATPAY_SECRET_KEYS.ICT,
    [ALATPAY_PUBLIC_ACCOUNTS.ELEARNING.businessId.toLowerCase()]: ALATPAY_SECRET_KEYS.ELEARNING,
};

export function getAlatpaySecretKeyByBusinessId(businessId?: string | null): string | undefined {
    if (!businessId) return undefined;
    return SECRET_KEY_BY_BUSINESS_ID[businessId.trim().toLowerCase()];
}

export function getAlatpaySecretKeyByReference(reference?: string | null): string {
    const ref = (reference || "").toUpperCase();
    if (
        ref.startsWith("ALUMNI-CERT-") ||
        ref.startsWith("ALUMNI-CONV-") ||
        ref.startsWith("ALUMNI-GOWN-") ||
        ref.startsWith("CERT-")
    ) {
        return ALATPAY_SECRET_KEYS.CERT;
    }
    if (
        ref.startsWith("ALUMNI-INC-") ||
        ref.startsWith("INC-") ||
        ref.startsWith("PRINT_") ||
        ref.startsWith("LATE_REG_")
    ) {
        return ALATPAY_SECRET_KEYS.ICT;
    }
    if (ref.startsWith("PAY-ADM-") || ref.startsWith("ACC-")) {
        return ALATPAY_SECRET_KEYS.STUDIO_1;
    }
    if (ref.startsWith("ELEARN-") || ref.startsWith("LMS-") || ref.startsWith("CBT-")) {
        return ALATPAY_SECRET_KEYS.ELEARNING;
    }
    return ALATPAY_SECRET_KEYS.MAIN;
}
