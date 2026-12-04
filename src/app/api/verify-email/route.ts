import { db } from "@/db/db";
import { users, emailVerificationTokens } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const { token } = body;

        if (!token) {
            return NextResponse.json(
                { code: "MISSING_TOKEN", message: "Verification token is required." },
                { status: 400 }
            );
        }

        // Look up the token together with the user record (even if expired) so we can
        // give clear, helpful feedback for already-verified or expired links.
        const [record] = await db
            .select({
                id: emailVerificationTokens.id,
                userId: emailVerificationTokens.userId,
                expiresAt: emailVerificationTokens.expiresAt,
                userEmail: users.email,
                emailVerified: users.emailVerified,
            })
            .from(emailVerificationTokens)
            .leftJoin(users, eq(emailVerificationTokens.userId, users.id))
            .where(eq(emailVerificationTokens.token, token))
            .limit(1);

        if (!record) {
            return NextResponse.json(
                {
                    code: "INVALID",
                    message:
                        "This verification link is invalid or has already been replaced by a newer email. If you already verified your email, try logging in, or request a fresh link below.",
                },
                { status: 400 }
            );
        }

        // Handle double-clicks, page refreshes, and email client link pre-fetchers gracefully
        if (record.emailVerified) {
            return NextResponse.json(
                {
                    message: "Your email is already verified! You can continue to log in.",
                    alreadyVerified: true,
                },
                { status: 200 }
            );
        }

        // Check expiration
        if (record.expiresAt && new Date(record.expiresAt).getTime() <= Date.now()) {
            return NextResponse.json(
                {
                    code: "EXPIRED",
                    email: record.userEmail || undefined,
                    message:
                        "This verification link has expired. Enter your email below (or click Resend) to get a fresh verification link.",
                },
                { status: 400 }
            );
        }

        // Mark user verified. Keep the token row intact so immediate double-clicks,
        // refreshes, or mail-client pre-fetches see `emailVerified = true` and succeed
        // instead of throwing a false "expired" error.
        await db
            .update(users)
            .set({ emailVerified: true })
            .where(eq(users.id, record.userId));

        return NextResponse.json({ message: "Email verified successfully!" }, { status: 200 });
    } catch (error: any) {
        console.error("Verification error:", error);
        return NextResponse.json({ message: "Internal server error" }, { status: 500 });
    }
}
