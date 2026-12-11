"use server";

import crypto from "crypto";
import { auth } from "@/auth";
import { logActivity } from "./audit";

// Payment gateway configuration (stored via system settings or env)
// The gateway enum is already in schema: paystack, flutterwave, remita, opay, manual

interface GatewayConfig {
    id: string;
    name: string;
    enabled: boolean;
    testMode: boolean;
    publicKey: string;
    secretKey: string;
    webhookUrl: string;
    icon: string;
}

const GATEWAY_DEFS: Record<string, { name: string; icon: string; envPrefix: string }> = {
    paystack: { name: 'Paystack', icon: '💚', envPrefix: 'PAYSTACK' },
    flutterwave: { name: 'Flutterwave', icon: '🟠', envPrefix: 'FLW' },
    remita: { name: 'Remita', icon: '🔵', envPrefix: 'REMITA' },
    alatpay: { name: 'ALATPay', icon: '🔴', envPrefix: 'ALATPAY' },
    opay: { name: 'OPay', icon: '🟢', envPrefix: 'OPAY' },
};

export async function getPaymentGatewayConfigs() {
    try {
        const session = await auth();
        if ((session?.user as any)?.role !== 'admin') return { error: "Unauthorized" };

        const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000';
        const gateways: GatewayConfig[] = Object.entries(GATEWAY_DEFS).map(([id, def]) => ({
            id,
            name: def.name,
            icon: def.icon,
            enabled: !!process.env[`${def.envPrefix}_PUBLIC_KEY`],
            testMode: process.env[`${def.envPrefix}_TEST_MODE`] === 'true',
            publicKey: process.env[`${def.envPrefix}_PUBLIC_KEY`] ? '••••' + (process.env[`${def.envPrefix}_PUBLIC_KEY`]?.slice(-6) || '') : '',
            secretKey: process.env[`${def.envPrefix}_SECRET_KEY`] ? '••••' + (process.env[`${def.envPrefix}_SECRET_KEY`]?.slice(-6) || '') : '',
            webhookUrl: `${baseUrl}/api/webhooks/${id}`,
        }));

        return { success: true, gateways };
    } catch (error) {
        console.error("Get Payment Gateways Error:", error);
        return { error: "Failed to fetch gateway configs." };
    }
}

export async function initiatePayment(gatewayOrRef: string, amount: number, refOrGateway: string, email: string, firstName?: string, lastName?: string, phone?: string, description?: string, targetBusinessId?: string, targetPublicKey?: string) {
    try {
        let gateway = gatewayOrRef;
        let reference = refOrGateway;

        // Auto-detect swapped gateway and reference arguments
        if (!GATEWAY_DEFS[gateway?.toLowerCase()] && GATEWAY_DEFS[reference?.toLowerCase()]) {
            const temp = gateway;
            gateway = reference;
            reference = temp;
        }

        const normalizedGateway = gateway?.toLowerCase();
        const def = GATEWAY_DEFS[normalizedGateway];
        if (!def) return { error: `Unknown payment gateway: "${gateway}"` };

        const publicKey = process.env[`${def.envPrefix}_PUBLIC_KEY`] || 
            (normalizedGateway === 'alatpay' ? (process.env.NEXT_PUBLIC_ALATPAY_API_KEY_MAIN || "73e09be1fb0f4f05a3b8207a068304d6") : undefined);
        const secretKey = process.env[`${def.envPrefix}_SECRET_KEY`] || 
            (normalizedGateway === 'alatpay' ? (process.env.ALATPAY_SECRET_KEY_MAIN || "9d1291db25c14a2ebf98a26eb77504cc") : undefined);

        if (!publicKey || !secretKey) {
            return { error: `${def.name} is not configured. Add ${def.envPrefix}_PUBLIC_KEY and ${def.envPrefix}_SECRET_KEY to .env` };
        }

        let paymentUrl = '';

        if (normalizedGateway === 'paystack') {
            const callbackUrl = reference?.startsWith('ALUMNI-')
                ? `${process.env.NEXTAUTH_URL}/alumni/certificate/verify?ref=${reference}`
                : reference?.startsWith('TR-')
                ? `${process.env.NEXTAUTH_URL}/transcript-application/verify?ref=${reference}`
                : `${process.env.NEXTAUTH_URL}/student/finance?ref=${reference}`;

            const res = await fetch('https://api.paystack.co/transaction/initialize', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${secretKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    email,
                    amount: amount * 100, // kobo
                    reference,
                    callback_url: callbackUrl,
                    first_name: firstName || '',
                    last_name: lastName || '',
                    phone: phone || '',
                    metadata: {
                        custom_fields: [
                            { display_name: "First Name", variable_name: "first_name", value: firstName || 'Student/Applicant' },
                            { display_name: "Last Name", variable_name: "last_name", value: lastName || '' },
                            { display_name: "Phone", variable_name: "phone", value: phone || '' }
                        ]
                    }
                }),
            });
            const data = await res.json();
            if (data.status) paymentUrl = data.data.authorization_url;
            else return { error: data.message || "Paystack initialization failed" };

        } else if (normalizedGateway === 'flutterwave') {
            const res = await fetch('https://api.flutterwave.com/v3/payments', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${secretKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    tx_ref: reference,
                    amount,
                    currency: 'NGN',
                    redirect_url: `${process.env.NEXTAUTH_URL}/student/finance?ref=${reference}`,
                    customer: { 
                        email,
                        name: `${firstName || ''} ${lastName || ''}`.trim() || 'Student/Applicant'
                    },
                    payment_options: 'card,banktransfer,ussd',
                }),
            });
            const data = await res.json();
            if (data.status === 'success') paymentUrl = data.data.link;
            else return { error: data.message || "Flutterwave initialization failed" };

        } else if (normalizedGateway === 'remita') {
            const isLive = process.env.REMITA_ENV !== 'demo';
            const merchantId = isLive ? "19201597339" : (process.env.REMITA_MERCHANT_ID || "19201597339");
            const serviceTypeId = isLive ? "8817651539" : (process.env.REMITA_SERVICE_TYPE_ID || "8817651539"); // ND1 Default
            const apiKey = isLive ? "6NYU4646" : (process.env.REMITA_API_KEY || "6NYU4646");
            const hash = crypto.createHash('sha512').update(`${merchantId}${serviceTypeId}${reference}${amount}${apiKey}`).digest('hex');
            
            const baseUrl = isLive ? 'https://login.remita.net' : 'https://demo.remita.net';
            
            const res = await fetch(`${baseUrl}/remita/exapp/api/v1/send/api/echannelsvc/merchant/api/paymentinit`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `remitaConsumerKey=${merchantId},remitaConsumerToken=${hash}`
                },
                body: JSON.stringify({
                    merchantId,
                    serviceTypeId,
                    amount: amount.toString(),
                    orderId: reference,
                    payerName: `${firstName || ''} ${lastName || ''}`.trim() || email.split('@')[0],
                    payerEmail: email,
                    payerPhone: "08000000000"
                }),
                signal: AbortSignal.timeout(15000)
            });
            const textResponse = await res.text();
            let data;
            try {
                data = JSON.parse(textResponse);
            } catch (e) {
                const match = textResponse.match(/jsonp\s*\(\s*(.*)\s*\)/s);
                if (match) {
                    data = JSON.parse(match[1]);
                } else {
                    return { error: "Invalid response from Remita" };
                }
            }
            
            const rrr = data.RRR || data.rrr;
            if (data.statuscode === '025' && rrr) {
                // Return a simulated checkout URL that handles Remita inline JS using the RRR
                paymentUrl = `/finance/checkout/simulate?gateway=remita&reference=${reference}&amount=${amount}&rrr=${rrr}`;
            } else {
                return { error: data.message || data.status || "Remita initialization failed" };
            }
        } else if (normalizedGateway === 'alatpay') {
            // Return a simulated checkout URL that handles ALATPay inline JS with properly matched Business ID + Public Key
            const { resolveAlatpayPublicCredentials } = await import('@/lib/alatpay-config');
            const resolvedAlat = resolveAlatpayPublicCredentials(targetBusinessId, targetPublicKey);
            paymentUrl = `/finance/checkout/simulate?gateway=alatpay&reference=${reference}&amount=${amount}&firstName=${encodeURIComponent(firstName || 'Student')}&lastName=${encodeURIComponent(lastName || 'Payer')}&email=${encodeURIComponent(email)}&phone=${encodeURIComponent(phone || '')}&description=${encodeURIComponent(description || '')}`;
            paymentUrl += `&businessId=${encodeURIComponent(resolvedAlat.businessId)}`;
            paymentUrl += `&publicKey=${encodeURIComponent(resolvedAlat.apiKey)}`;
        } else {
            // OPay: infrastructure placeholder
            return { error: `${def.name} integration coming soon.` };
        }

        await logActivity('initiate_payment', 'payment', undefined, { gateway: normalizedGateway, amount, reference });

        return { success: true, paymentUrl };
    } catch (error: any) {
        console.error("Initiate Payment Error:", error);
        return { error: error.message || "Payment initialization failed" };
    }
}

export async function verifyPayment(gateway: string, reference: string, rrr?: string, targetSecretKey?: string) {
    try {
        const def = GATEWAY_DEFS[gateway];
        if (!def) return { error: "Unknown gateway" };

        const { getBursarySettings } = await import('@/actions/bursary');
        const settings = await getBursarySettings();

        const dbSecretKey = settings[`gateway_${gateway}_key`];
        let secretKey = targetSecretKey || dbSecretKey || process.env[`${def.envPrefix}_SECRET_KEY`] || process.env[`${def.envPrefix}_API_KEY`];
        
        if (gateway === 'alatpay') {
            // For ALATPay, always resolve the designated account secret key by reference prefix
            // (e.g. PAY-ADM- / ACC- -> FSS TECH STUDIO 1) unless an explicit targetSecretKey was passed,
            // so a generic MAIN key in bursary_settings or env cannot break STUDIO_1 verification.
            const { getAlatpaySecretKeyByReference } = await import('@/lib/alatpay-server');
            secretKey = targetSecretKey || getAlatpaySecretKeyByReference(reference) || secretKey;
        }

        if (!secretKey) return { error: `${def.name} not configured` };

        let verified = false;
        let amount = 0;

        if (gateway === 'paystack') {
            const res = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
                headers: { 'Authorization': `Bearer ${secretKey}` },
            });
            const data = await res.json();
            verified = data.data?.status === 'success';
            amount = (data.data?.amount || 0) / 100;
            if (!verified) {
                return { error: data.message || `Transaction not successful (${data.data?.status || 'Unknown'})` };
            }

        } else if (gateway === 'flutterwave') {
            const res = await fetch(`https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${reference}`, {
                headers: { 'Authorization': `Bearer ${secretKey}` },
            });
            const data = await res.json();
            verified = data.data?.status === 'successful';
            amount = data.data?.amount || 0;
            if (!verified) {
                return { error: data.message || `Transaction not successful (${data.data?.status || 'Unknown'})` };
            }
        } else if (gateway === 'remita') {
            const isLive = process.env.REMITA_ENV !== 'demo';
            const merchantId = isLive ? "19201597339" : (process.env.REMITA_MERCHANT_ID || "19201597339");
            const apiKey = isLive ? "6NYU4646" : (process.env.REMITA_API_KEY || "6NYU4646");
            
            const baseUrl = isLive ? 'https://login.remita.net' : 'https://demo.remita.net';
            
            let url = '';
            let hash = '';
            
            if (rrr && rrr.trim().length > 0) {
                // Verify by RRR (More reliable for inline transactions)
                hash = crypto.createHash('sha512').update(`${rrr}${apiKey}${merchantId}`).digest('hex');
                url = `${baseUrl}/remita/exapp/api/v1/send/api/echannelsvc/${merchantId}/${rrr}/${hash}/status.reg`;
            } else {
                // Verify by Order ID
                hash = crypto.createHash('sha512').update(`${reference}${apiKey}${merchantId}`).digest('hex');
                url = `${baseUrl}/remita/exapp/api/v1/send/api/echannelsvc/${merchantId}/${reference}/${hash}/status.reg`;
            }
            
            const res = await fetch(url, {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `remitaConsumerKey=${merchantId},remitaConsumerToken=${hash}`
                },
                signal: AbortSignal.timeout(15000)
            });
            const data = await res.json();
            
            verified = data.status === '00' || data.status === '01'; // 00 means successful, 01 means successful
            amount = data.amount || 0;
            if (!verified) {
                return { error: data.message || `Transaction failed. Response: ${JSON.stringify(data)}` };
            }
        } else if (gateway === 'alatpay') {
            const isLive = process.env.ALATPAY_ENV !== 'demo';
            const baseUrl = isLive ? 'https://openapi.wemaonline.com' : 'https://openapi.wemaonline.com';
            const businessId = settings['gateway_alatpay_business_id'] || process.env.ALATPAY_BUSINESS_ID || process.env.NEXT_PUBLIC_ALATPAY_BUSINESS_ID_MAIN;
            
            let gatewayTransactionId: string | undefined;

            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 30000);
                const res = await fetch(`${baseUrl}/alatpaytransaction/api/v1/transactions?reference=${reference}`, {
                    headers: {
                        'Ocp-Apim-Subscription-Key': secretKey
                    },
                    signal: controller.signal
                });
                clearTimeout(timeoutId);
                
                if (res.ok) {
                    const data = await res.json();
                    const txData = data?.data || data;
                    const txStatus = String(txData?.status ?? data?.status ?? '').trim().toLowerCase();
                    verified = ['successful', 'approved', 'completed', 'success', 'paid'].includes(txStatus);
                    amount = txData?.amount || data?.amount || 0;
                    gatewayTransactionId = txData?.transactionId || txData?.transaction_id || txData?.id || data?.transactionId || data?.transaction_id || undefined;
                    
                    if (!verified) {
                        return { error: `ALATPay transaction not successful (Status: ${txData?.status || data?.status || 'Unknown'})` };
                    }
                } else {
                    const errorBody = await res.text().catch(() => 'Unknown');
                    console.error(`ALATPay verify HTTP ${res.status} for ref ${reference}: ${errorBody}`);
                    return { error: `ALATPay API returned HTTP ${res.status}. Could not verify transaction.` };
                }
            } catch (e: any) {
                console.error(`[ALATPay] Verification API unreachable for ref ${reference}: ${e?.message || e}`);
                return { error: `ALATPay verification API unreachable: ${e?.message || 'Network error'}` };
            }

            return { success: true, verified, amount, gateway, gatewayTransactionId };
        }

        return { success: true, verified, amount, gateway };
    } catch (error: any) {
        console.error("Verify Payment Error:", error);
        return { error: error.message || "Payment verification failed" };
    }
}
