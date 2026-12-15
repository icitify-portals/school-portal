"use client";

import React, { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertCircle, Loader2 } from "lucide-react";
import { resolveAlatpayPublicCredentials } from "@/lib/alatpay-config";

interface AlatpayInlineCheckoutProps {
    reference: string;
    amount: number;
    email: string;
    firstName: string;
    lastName: string;
    onSuccess: (response?: any) => void;
    onClose: () => void;
    onError?: (error: any) => void;
    targetBusinessId?: string;
    publicKey?: string;
    phone?: string;
    description?: string;
    session?: string | null;
}

export function AlatpayInlineCheckout({
    reference,
    amount,
    email,
    firstName,
    lastName,
    onSuccess,
    onClose,
    onError,
    targetBusinessId,
    publicKey,
    phone,
    description,
    session,
}: AlatpayInlineCheckoutProps) {
    const [isScriptLoaded, setIsScriptLoaded] = useState(false);
    const [gatewayError, setGatewayError] = useState<string | null>(null);
    const [isOpening, setIsOpening] = useState(false);
    const hasAutoTriggeredRef = useRef(false);
    const hasCompletedRef = useRef(false);
    const isUnmountingRef = useRef(false);
    const popupRef = useRef<any>(null);

    useEffect(() => {
        // Ensure no legacy service worker cache interferes with ALATPay SDK or checkout
        if (typeof window !== "undefined") {
            if ("caches" in window) {
                caches.keys().then((keys) => {
                    keys.forEach((k) => {
                        if (k.startsWith("fss-")) {
                            caches.delete(k).catch(() => {});
                        }
                    });
                }).catch(() => {});
            }
            if ("serviceWorker" in navigator) {
                navigator.serviceWorker.getRegistrations().then((regs) => {
                    regs.forEach((reg) => reg.update().catch(() => {}));
                }).catch(() => {});
            }
        }

        // Check if already loaded
        // @ts-ignore
        if (typeof window !== "undefined" && window.Alatpay) {
            setIsScriptLoaded(true);
            return;
        }

        // Poll for Alatpay object in case onload fails or script was injected by another component
        const interval = setInterval(() => {
            // @ts-ignore
            if (typeof window !== "undefined" && window.Alatpay) {
                setIsScriptLoaded(true);
                clearInterval(interval);
            }
        }, 500);

        // Check if script tag already exists to prevent duplicate injections
        const existingScript = document.querySelector('script[src="https://web.alatpay.ng/js/alatpay.js"]');
        if (!existingScript) {
            const script = document.createElement("script");
            script.src = "https://web.alatpay.ng/js/alatpay.js";
            script.async = true;
            script.onload = () => {
                setIsScriptLoaded(true);
                clearInterval(interval);
                console.log("ALATPay Script Loaded Successfully");
            };
            script.onerror = () => {
                console.error("Failed to load ALATPay script");
                clearInterval(interval);
            };
            document.head.appendChild(script);
        }

        return () => {
            clearInterval(interval);
        };
    }, []);

    const getBusinessCredentials = (reqBusinessId?: string) => {
        return resolveAlatpayPublicCredentials(reqBusinessId, publicKey);
    };

    const { businessId, apiKey } = getBusinessCredentials(targetBusinessId);
    
    // Log immediately when the component renders so it's easy to see
    if (typeof window !== "undefined") {
        console.log("ALATPAY DEBUG -> Business ID:" + businessId);
        console.log("ALATPAY DEBUG -> public key:" + apiKey);
    }

    const makePayment = () => {
        if (!Number.isFinite(amount) || amount <= 0) {
            setGatewayError("Invalid payment amount. Please reload and try again.");
            return;
        }

        // @ts-ignore
        if (typeof window !== "undefined" && window.Alatpay) {
            setGatewayError(null);
            setIsOpening(true);
            try {
                // Close any previously open instance before starting a fresh one
                try {
                    popupRef.current?.close?.();
                } catch {}

                const cleanFirstName = firstName?.trim() || "Applicant";
                const cleanLastName = lastName?.trim() || cleanFirstName;
                const cleanEmail = email?.trim() || "applicant@fssibadan.edu.ng";
                const rawDigits = (phone || "").replace(/\D/g, "");
                const normalizedPhone = rawDigits.startsWith("234") && rawDigits.length === 13
                    ? `0${rawDigits.slice(3)}`
                    : rawDigits;
                const cleanPhone = normalizedPhone.length >= 10 && normalizedPhone.length <= 15
                    ? normalizedPhone
                    : "08012345678";
                const cleanAmount = Math.round(amount * 100) / 100;
                // Sanitize description/purpose so repeated parentheses or special characters
                // (e.g. "2026/2027 Admission Fees (v2) (v2)") never trip ALATPay's Azure WAF (403 HTML).
                const cleanDescription = (description || "School Portal Payment")
                    .replace(/[()[\]{}<>'"`;\\]/g, " ")
                    .replace(/\s+/g, " ")
                    .trim() || "School Portal Payment";

                const handleApproved = (response: any) => {
                    if (hasCompletedRef.current) return;
                    hasCompletedRef.current = true;
                    setIsOpening(false);
                    toast.success("Payment received. Finalizing your transaction...");
                    onSuccess(response);
                };

                // @ts-ignore
                const popup = window.Alatpay.setup({
                    apiKey,
                    businessId,
                    email: cleanEmail,
                    amount: cleanAmount,
                    currency: "NGN",
                    firstName: cleanFirstName,
                    lastName: cleanLastName,
                    phone: cleanPhone,
                    metadata: JSON.stringify({
                        payment_purpose: cleanDescription,
                        session: session || "2025/2026",
                        user_email: cleanEmail,
                        reference,
                    }),
                    // ALATPay v2.0.1 defaults to a 4.5s handshake timeout and falls back to
                    // top-level redirect to web.alatpay.ng/embed (which fails with
                    // "Setup configuration not found. This page cannot be used directly.").
                    // Keep checkout in the iframe with a generous timeout for mobile networks
                    // and disable broken popup/redirect fallbacks so users can cleanly retry.
                    fallback: {
                        handshakeTimeoutMs: 30000,
                        enablePopup: false,
                        enableRedirect: false,
                        forceTransport: "iframe",
                    },
                    onTransaction: function (response: any) {
                        console.log("ALATPay onTransaction response:", JSON.stringify(response));
                        const statusStr = String(response?.status ?? "").trim().toLowerCase();
                        const nestedStatusStr = String(
                            response?.data?.status ??
                            response?.data?.transactionStatus ??
                            response?.transactionStatus ??
                            ""
                        ).trim().toLowerCase();
                        const messageStr = String(response?.message ?? response?.data?.message ?? "").trim().toLowerCase();
                        const isFailureMessage =
                            messageStr.includes("fail") ||
                            messageStr.includes("declin") ||
                            messageStr.includes("cancel") ||
                            messageStr.includes("error");
                        const successKeywords = ["approved", "successful", "success", "completed", "paid"];
                        const isApproved =
                            response?.status === true ||
                            response?.data?.status === true ||
                            successKeywords.includes(statusStr) ||
                            successKeywords.includes(nestedStatusStr) ||
                            (!isFailureMessage && successKeywords.some((kw) => messageStr.includes(kw)));

                        if (isApproved) {
                            handleApproved(response);
                        } else {
                            setIsOpening(false);
                            onError?.(response);
                        }
                    },
                    onSuccess: function (response: any) {
                        console.log("ALATPay onSuccess response:", JSON.stringify(response));
                        handleApproved(response);
                    },
                    onError: function (err: any) {
                        if (hasCompletedRef.current) return;
                        setIsOpening(false);
                        const rawMsg = typeof err === "string" ? err : err?.message || "Failed to connect to ALATPay.";
                        console.error("ALATPay Checkout Error:", err);
                        const friendlyMsg = rawMsg.toLowerCase().includes("redirect fallback")
                            ? "ALATPay took too long to respond on your network. Please tap the Pay button below to try again."
                            : rawMsg;
                        setGatewayError(friendlyMsg);
                        toast.error(friendlyMsg);
                    },
                    onClose: function () {
                        setIsOpening(false);
                        if (hasCompletedRef.current || isUnmountingRef.current) {
                            return;
                        }
                        onClose();
                    },
                });

                popupRef.current = popup;
                Promise.resolve(popup.show()).catch((err: any) => {
                    setIsOpening(false);
                    const msg = typeof err === "string" ? err : err?.message || "Failed to open ALATPay checkout. Please try again.";
                    console.error("ALATPay show() Error:", err);
                    setGatewayError(msg);
                    toast.error(msg);
                });
            } catch (err: any) {
                setIsOpening(false);
                const msg = err?.message || "Failed to initialize payment gateway. Please check configuration.";
                console.error("ALATPay Error:", err);
                setGatewayError(msg);
                toast.error(msg);
                onError?.(err);
            }
        } else {
            console.error("ALATPay script not loaded");
            toast.error("Payment Gateway is still loading. Please try again in a few seconds.");
            onError?.("Payment Gateway Error");
        }
    };

    useEffect(() => {
        if (isScriptLoaded && Number.isFinite(amount) && amount > 0 && !hasAutoTriggeredRef.current) {
            hasAutoTriggeredRef.current = true;
            // Auto-trigger payment modal to save an extra click
            makePayment();
        }
    }, [isScriptLoaded, amount]);

    useEffect(() => {
        isUnmountingRef.current = false;
        return () => {
            isUnmountingRef.current = true;
            try {
                popupRef.current?.close?.();
            } catch {}
        };
    }, []);

    return (
        <div className="fixed inset-0 z-[99999] bg-slate-900/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-2xl flex flex-col items-center text-center space-y-6">
                <div className={`w-16 h-16 rounded-full flex items-center justify-center ${gatewayError ? "bg-amber-100 text-amber-600" : "bg-rose-100 text-rose-600"}`}>
                    {gatewayError ? <AlertCircle className="w-8 h-8" /> : <Loader2 className="w-8 h-8 animate-spin" />}
                </div>
                <div>
                    <h3 className="text-xl font-black text-slate-900">
                        {gatewayError ? "ALATPay Connection Delayed" : "Connecting to ALATPay"}
                    </h3>
                    <p className="text-sm text-slate-500 mt-2 font-medium">
                        {gatewayError || `Please complete your payment of ₦${amount.toLocaleString()} in the secure ALATPay window.`}
                    </p>
                </div>
                
                <button
                    onClick={makePayment}
                    disabled={!isScriptLoaded || isOpening}
                    className={`w-full py-4 rounded-xl font-black text-lg transition-all shadow-xl flex items-center justify-center gap-2 ${
                        isScriptLoaded && !isOpening
                        ? "bg-[#8A2132] hover:bg-[#6c1a27] text-white shadow-[#8A2132]/30" 
                        : "bg-slate-200 text-slate-400 cursor-not-allowed shadow-none"
                    }`}
                >
                    {isScriptLoaded ? (
                        isOpening ? (
                            <>
                                <Loader2 className="w-5 h-5 animate-spin" />
                                Opening ALATPay...
                            </>
                        ) : (
                            <>
                                <span className="font-extrabold tracking-widest text-white mr-1">ALATPay</span>
                                {gatewayError ? "Retry" : "Pay"} ₦{amount.toLocaleString()}
                            </>
                        )
                    ) : (
                        <>
                            <Loader2 className="w-5 h-5 animate-spin" />
                            Loading...
                        </>
                    )}
                </button>
                <button onClick={onClose} className="text-slate-400 font-bold text-sm hover:text-slate-600">
                    Cancel Payment
                </button>
            </div>
        </div>
    );
}
