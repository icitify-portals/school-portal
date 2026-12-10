export interface AlatpayPublicAccount {
    businessName: string;
    businessId: string;
    publicKey: string;
}

const KNOWN_EXPIRED_PUBLIC_KEYS = new Set([
    "368ac2c83a574b25a0313e403fab0657",
    "01b86183964c4f1fb4654990bc48e969",
    "1132c914d20e4d56b111f22f597fdbfb",
    "75b14c1b12bd4f8687f2d22bb049a253",
    "83b29093d333471f9fba0fd4d91efda7",
    "8d20bef5b57f4972a7a05e7156d295c2",
    "84d105bdef7f420b887c442ff7092027",
    "e0ae454c5c9a4dcebefe3388d95a0548",
]);

function pickActivePublicKey(envValue: string | undefined, fallback: string): string {
    const trimmed = envValue?.trim();
    if (!trimmed || KNOWN_EXPIRED_PUBLIC_KEYS.has(trimmed)) {
        return fallback;
    }
    return trimmed;
}

export const ALATPAY_PUBLIC_ACCOUNTS = {
    MAIN: {
        businessName: "FSS TECH STUDIO",
        businessId: process.env.NEXT_PUBLIC_ALATPAY_BUSINESS_ID_MAIN || "0cb45b96-9b38-46e5-5d2f-08dd240a980b",
        publicKey: pickActivePublicKey(process.env.NEXT_PUBLIC_ALATPAY_API_KEY_MAIN, "73e09be1fb0f4f05a3b8207a068304d6"),
    },
    STUDIO_1: {
        businessName: "FSS TECH STUDIO 1",
        businessId: process.env.NEXT_PUBLIC_ALATPAY_BUSINESS_ID_1 || "ba517b45-1b7b-4f95-839b-08ddbd7740b3",
        publicKey: pickActivePublicKey(process.env.NEXT_PUBLIC_ALATPAY_API_KEY_1, "1d7a0fd8ca3b442db5c05ca5162546dc"),
    },
    CERT: {
        businessName: "FSS TECH STUDIO-CERT",
        businessId: process.env.NEXT_PUBLIC_ALATPAY_BUSINESS_ID_CERT || "254d0a99-84ce-4cb0-3828-08dddfda2e81",
        publicKey: pickActivePublicKey(process.env.NEXT_PUBLIC_ALATPAY_API_KEY_CERT, "481ead739727420cbb0fd96dcf4626c9"),
    },
    ICT: {
        businessName: "FSS TECH STUDIO-ICT",
        businessId: process.env.NEXT_PUBLIC_ALATPAY_BUSINESS_ID_ICT || "181087d9-ec63-4efa-e9f3-08dddfe20b95",
        publicKey: pickActivePublicKey(process.env.NEXT_PUBLIC_ALATPAY_API_KEY_ICT, "ce7cb0ed0dca464fa0ac0bf12458e3f9"),
    },
    ELEARNING: {
        businessName: "FSS TECH STUDIO - ELEARNING",
        businessId: process.env.NEXT_PUBLIC_ALATPAY_BUSINESS_ID_ELEARNING || "9c31ab8e-c9e1-46a3-622a-08dd317bd925",
        publicKey: pickActivePublicKey(process.env.NEXT_PUBLIC_ALATPAY_API_KEY_ELEARNING, "b252f13931784be797dc411f1ae1d650"),
    },
} as const;

const PUBLIC_KEY_BY_BUSINESS_ID: Record<string, string> = {
    [ALATPAY_PUBLIC_ACCOUNTS.MAIN.businessId.toLowerCase()]: ALATPAY_PUBLIC_ACCOUNTS.MAIN.publicKey,
    [ALATPAY_PUBLIC_ACCOUNTS.STUDIO_1.businessId.toLowerCase()]: ALATPAY_PUBLIC_ACCOUNTS.STUDIO_1.publicKey,
    [ALATPAY_PUBLIC_ACCOUNTS.CERT.businessId.toLowerCase()]: ALATPAY_PUBLIC_ACCOUNTS.CERT.publicKey,
    [ALATPAY_PUBLIC_ACCOUNTS.ICT.businessId.toLowerCase()]: ALATPAY_PUBLIC_ACCOUNTS.ICT.publicKey,
    [ALATPAY_PUBLIC_ACCOUNTS.ELEARNING.businessId.toLowerCase()]: ALATPAY_PUBLIC_ACCOUNTS.ELEARNING.publicKey,
};

export function getAlatpayPublicKeyByBusinessId(businessId?: string | null): string | undefined {
    if (!businessId) return undefined;
    return PUBLIC_KEY_BY_BUSINESS_ID[businessId.trim().toLowerCase()];
}

export function getAlatpayBusinessIdByAccountName(accountName?: string | null): string | undefined {
    if (!accountName) return undefined;
    const normalized = accountName.trim().toUpperCase();
    if (normalized.includes("STUDIO 1") || normalized.includes("STUDIO_1") || normalized.includes("ADMISSION")) {
        return ALATPAY_PUBLIC_ACCOUNTS.STUDIO_1.businessId;
    }
    if (normalized.includes("CERT")) {
        return ALATPAY_PUBLIC_ACCOUNTS.CERT.businessId;
    }
    if (normalized.includes("ICT")) {
        return ALATPAY_PUBLIC_ACCOUNTS.ICT.businessId;
    }
    if (normalized.includes("ELEARNING") || normalized.includes("E-LEARNING")) {
        return ALATPAY_PUBLIC_ACCOUNTS.ELEARNING.businessId;
    }
    if (normalized.includes("TECH STUDIO")) {
        return ALATPAY_PUBLIC_ACCOUNTS.MAIN.businessId;
    }
    return undefined;
}

export function resolveAlatpayPublicCredentials(
    reqBusinessId?: string | null,
    overridePublicKey?: string | null
): { businessId: string; apiKey: string } {
    const resolvedBusinessId = (reqBusinessId && reqBusinessId.trim()) || ALATPAY_PUBLIC_ACCOUNTS.MAIN.businessId;
    const mappedKey = getAlatpayPublicKeyByBusinessId(resolvedBusinessId);

    // Always prefer the canonical rotated public key for any known FSS businessId
    // so a stale or mismatched DB/URL publicKey can never break checkout.
    if (mappedKey) {
        return {
            businessId: resolvedBusinessId,
            apiKey: mappedKey,
        };
    }

    const cleanOverride = overridePublicKey?.trim();
    if (cleanOverride && !KNOWN_EXPIRED_PUBLIC_KEYS.has(cleanOverride)) {
        return {
            businessId: resolvedBusinessId,
            apiKey: cleanOverride,
        };
    }

    return {
        businessId: resolvedBusinessId,
        apiKey: cleanOverride || ALATPAY_PUBLIC_ACCOUNTS.MAIN.publicKey,
    };
}
