import { NextResponse } from 'next/server';
import { db } from '@/db';
import { payment_transactions, transactions, users, students, admissionApplicationsV2 } from '@/db/schema';
import { and, desc, eq, gte } from 'drizzle-orm';

function parseMetadata(raw: unknown): Record<string, any> {
    if (!raw) return {};
    if (typeof raw === 'object') return raw as Record<string, any>;
    if (typeof raw === 'string') {
        try {
            const parsed = JSON.parse(raw);
            return typeof parsed === 'object' && parsed !== null ? parsed : {};
        } catch {
            return {};
        }
    }
    return {};
}

export async function POST(request: Request) {
    try {
        const payload = await request.json();

        console.log("ALATPay Webhook Received:", JSON.stringify(payload));

        const transactionData =
            payload?.Value?.Data ||
            payload?.value?.data ||
            payload?.Data ||
            payload?.data ||
            null;

        if (!transactionData || typeof transactionData !== 'object') {
            return NextResponse.json({ message: "Invalid payload structure" }, { status: 400 });
        }

        const rawStatus = String(
            transactionData.Status ??
            transactionData.status ??
            transactionData.TransactionStatus ??
            transactionData.transactionStatus ??
            ''
        ).trim().toLowerCase();

        const isCompleted = ['completed', 'successful', 'success', 'approved', 'paid'].includes(rawStatus);

        const customer = transactionData.Customer || transactionData.customer || {};
        const metadataObj = {
            ...parseMetadata(transactionData.Metadata ?? transactionData.metadata),
            ...parseMetadata(customer.Metadata ?? customer.metadata),
        };

        // ALATPay Bank Transfer generates its own UUID TransactionId, while our portal reference
        // (e.g. PAY-ADM-2026-XXXXXX) is stored inside metadata.reference.
        const candidateRefs = Array.from(
            new Set(
                [
                    metadataObj.reference,
                    metadataObj.orderId,
                    transactionData.OrderId,
                    transactionData.orderId,
                    transactionData.Reference,
                    transactionData.reference,
                    customer.TransactionId,
                    customer.transactionId,
                    transactionData.TransactionId,
                    transactionData.transactionId,
                ]
                    .map((v) => (typeof v === 'string' ? v.trim() : ''))
                    .filter(Boolean)
            )
        );

        const gatewayTransactionId = String(
            transactionData.TransactionId ||
            transactionData.transactionId ||
            transactionData.Id ||
            transactionData.id ||
            ''
        ).trim() || null;

        if (!isCompleted) {
            console.log(`ALATPay webhook ignored for non-completed status "${rawStatus}" (refs: ${candidateRefs.join(', ')})`);
            return NextResponse.json({ message: "Transaction not completed" }, { status: 200 });
        }

        console.log(`ALATPay Webhook: Gateway Transaction ID: ${gatewayTransactionId}, Candidate Refs: ${candidateRefs.join(', ')}`);

        // 1. Check `payment_transactions` table for Wallets / standard bills
        let originalTx: typeof payment_transactions.$inferSelect | undefined;
        let matchedPayTxRef: string | undefined;
        for (const ref of candidateRefs) {
            const [row] = await db
                .select()
                .from(payment_transactions)
                .where(eq(payment_transactions.transactionReference, ref))
                .limit(1);
            if (row) {
                originalTx = row;
                matchedPayTxRef = ref;
                break;
            }
        }

        if (originalTx && matchedPayTxRef && originalTx.status !== 'paid') {
            const metadataWithGwTxId = JSON.stringify({ ...payload, gatewayTransactionId });

            await db.update(payment_transactions)
                .set({ status: 'paid', metadata: metadataWithGwTxId })
                .where(eq(payment_transactions.transactionReference, matchedPayTxRef));

            const { processPayment } = await import('@/actions/bursary');
            const [student] = await db.select().from(students).where(eq(students.userId, originalTx.userId)).limit(1);

            if (student) {
                let billId = undefined;
                try {
                    const meta = originalTx.metadata ? JSON.parse(originalTx.metadata as string) : {};
                    billId = meta.billId;
                } catch {}

                await processPayment({
                    studentId: student.id,
                    amount: originalTx.amount,
                    purpose: originalTx.transactionType,
                    gateway: 'alatpay',
                    gatewayReference: matchedPayTxRef,
                    billId: billId
                });
                console.log(`ALATPay Webhook: Processed wallet/bill payment ${matchedPayTxRef} (gwTxId: ${gatewayTransactionId})`);
            }
            return NextResponse.json({ message: "Webhook processed successfully" }, { status: 200 });
        }

        // 2. Check `transactions` table for Admission / Acceptance / Split payments by candidate refs
        let splitTx: typeof transactions.$inferSelect | undefined;
        for (const ref of candidateRefs) {
            const [row] = await db
                .select()
                .from(transactions)
                .where(eq(transactions.gatewayReference, ref))
                .limit(1);
            if (row) {
                splitTx = row;
                break;
            }
        }

        // 3. Fallback for Bank Transfer when ALATPay omits metadata: match most recent pending ALATPay
        //    admission/acceptance transaction for this customer's email + amount within the last 24h.
        if (!splitTx) {
            const customerEmail = String(
                customer.Email || customer.email || metadataObj.user_email || ''
            ).trim().toLowerCase();
            const webhookAmount = Number(transactionData.Amount ?? transactionData.amount ?? 0);

            if (customerEmail && Number.isFinite(webhookAmount) && webhookAmount > 0) {
                const [applicantUser] = await db
                    .select({ id: users.id })
                    .from(users)
                    .where(eq(users.email, customerEmail))
                    .limit(1);

                if (applicantUser) {
                    const apps = await db
                        .select({ id: admissionApplicationsV2.id })
                        .from(admissionApplicationsV2)
                        .where(eq(admissionApplicationsV2.applicantId, applicantUser.id));

                    const appIds = new Set(apps.map((a) => a.id));
                    if (appIds.size > 0) {
                        const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
                        const pendingTxs = await db
                            .select()
                            .from(transactions)
                            .where(
                                and(
                                    eq(transactions.gateway, 'alatpay'),
                                    eq(transactions.status, 'pending'),
                                    gte(transactions.createdAt, since)
                                )
                            )
                            .orderBy(desc(transactions.id))
                            .limit(50);

                        splitTx = pendingTxs.find((t) => {
                            const txAmt = parseFloat(t.amount || '0');
                            if (Math.abs(txAmt - webhookAmount) > 1) return false;
                            const purposeMatch = t.purpose?.match(/Application ID:\s*(\d+)/);
                            if (!purposeMatch) return false;
                            return appIds.has(parseInt(purposeMatch[1], 10));
                        });
                    }
                }
            }
        }

        if (splitTx && splitTx.gatewayReference) {
            if (splitTx.status !== 'completed') {
                const { resolveOnlinePaymentAction } = await import('@/actions/bursary');
                await resolveOnlinePaymentAction(splitTx.gatewayReference, 'completed', undefined, true, gatewayTransactionId);
                console.log(`ALATPay Webhook: Processed split/admission payment ${splitTx.gatewayReference} (gwTxId: ${gatewayTransactionId})`);
            } else {
                console.log(`ALATPay Webhook: Transaction ${splitTx.gatewayReference} already completed.`);
            }
        } else {
            console.log(`ALATPay Webhook: No matching transaction found (refs: ${candidateRefs.join(', ')}, gwTxId: ${gatewayTransactionId}).`);
        }

        return NextResponse.json({ message: "Webhook processed successfully" }, { status: 200 });

    } catch (error: any) {
        console.error("ALATPay Webhook Error:", error);
        return NextResponse.json({ message: "Internal Server Error", error: error.message }, { status: 500 });
    }
}
