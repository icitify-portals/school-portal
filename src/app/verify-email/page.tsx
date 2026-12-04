"use client";

import { useEffect, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Loader2, CheckCircle2, XCircle, Mail, Send } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function VerifyEmailContent() {
    const searchParams = useSearchParams();
    const token = searchParams.get("token");

    const [status, setStatus] = useState<"loading" | "success" | "error" | "resend_only">(
        token ? "loading" : "resend_only"
    );
    const [message, setMessage] = useState(
        token
            ? "Verifying your email address..."
            : "Need a fresh email verification link? Enter your registered email address below."
    );
    const [resendEmail, setResendEmail] = useState("");
    const [resending, setResending] = useState(false);
    const [resendFeedback, setResendFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

    useEffect(() => {
        if (!token) {
            setStatus("resend_only");
            return;
        }

        const verify = async () => {
            try {
                const res = await fetch("/api/verify-email", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ token }),
                });

                const data = await res.json();

                if (res.ok) {
                    setStatus("success");
                    setMessage(data.message || "Email verified successfully!");
                } else {
                    setStatus("error");
                    setMessage(data.message || "Verification failed.");
                    if (data.email) {
                        setResendEmail(data.email);
                    }
                }
            } catch {
                setStatus("error");
                setMessage("An error occurred during verification. Please try again or request a fresh link below.");
            }
        };

        verify();
    }, [token]);

    const handleResend = async (e: React.FormEvent) => {
        e.preventDefault();
        const cleaned = resendEmail.trim();
        if (!cleaned) return;

        setResending(true);
        setResendFeedback(null);
        try {
            const res = await fetch("/api/resend-verification", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: cleaned }),
            });
            const data = await res.json();
            if (res.ok) {
                if (data.alreadyVerified) {
                    setStatus("success");
                    setMessage(data.message || "Your email is already verified! You can log in now.");
                } else {
                    setResendFeedback({
                        type: "success",
                        text: data.message || "A fresh verification link has been sent! Please check your inbox and spam folder.",
                    });
                }
            } else {
                setResendFeedback({
                    type: "error",
                    text: data.message || "Could not resend verification email.",
                });
            }
        } catch {
            setResendFeedback({
                type: "error",
                text: "Network error while resending. Please try again.",
            });
        } finally {
            setResending(false);
        }
    };

    return (
        <Card className="w-full max-w-md border-none shadow-xl rounded-[2rem] bg-white text-center p-6">
            <CardHeader>
                <div className="flex justify-center mb-4">
                    {status === "loading" && <Loader2 className="w-16 h-16 text-indigo-600 animate-spin" />}
                    {status === "success" && <CheckCircle2 className="w-16 h-16 text-emerald-500" />}
                    {status === "error" && <XCircle className="w-16 h-16 text-rose-500" />}
                    {status === "resend_only" && <Mail className="w-16 h-16 text-indigo-600" />}
                </div>
                <CardTitle className="text-2xl font-bold text-slate-900">
                    {status === "loading" && "Verifying Email"}
                    {status === "success" && "Email Verified!"}
                    {status === "error" && "Verification Link Expired"}
                    {status === "resend_only" && "Resend Verification Link"}
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
                <p className="text-slate-600 text-sm leading-relaxed">{message}</p>

                {status === "success" && (
                    <Button asChild className="w-full bg-emerald-600 hover:bg-emerald-700 py-6 rounded-xl text-base font-bold h-auto">
                        <Link href="/login">Continue to Login</Link>
                    </Button>
                )}

                {(status === "error" || status === "resend_only") && (
                    <div className="space-y-4 text-left">
                        <form onSubmit={handleResend} className="space-y-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                            <label className="text-xs font-bold uppercase tracking-wider text-slate-500 block">
                                Request a Fresh Verification Email (Valid 72 Hours)
                            </label>
                            <Input
                                type="email"
                                required
                                placeholder="Enter your registered email address"
                                value={resendEmail}
                                onChange={(e) => setResendEmail(e.target.value)}
                                className="h-11 rounded-xl bg-white"
                            />
                            <Button
                                type="submit"
                                disabled={resending}
                                className="w-full h-11 rounded-xl bg-indigo-600 hover:bg-indigo-700 font-bold gap-2"
                            >
                                {resending ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                    <Send className="w-4 h-4" />
                                )}
                                {resending ? "Sending..." : "Send Fresh Verification Link"}
                            </Button>

                            {resendFeedback && (
                                <p
                                    className={`text-xs font-semibold p-3 rounded-xl ${
                                        resendFeedback.type === "success"
                                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                            : "bg-rose-50 text-rose-700 border border-rose-200"
                                    }`}
                                >
                                    {resendFeedback.text}
                                </p>
                            )}
                        </form>

                        <div className="grid grid-cols-2 gap-2">
                            <Button asChild variant="outline" className="h-11 rounded-xl font-bold text-xs">
                                <Link href="/login">Try Logging In</Link>
                            </Button>
                            <Button asChild variant="outline" className="h-11 rounded-xl font-bold text-xs">
                                <Link href="/register">New Registration</Link>
                            </Button>
                        </div>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}

export default function VerifyEmailPage() {
    return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
            <Suspense fallback={<Loader2 className="w-8 h-8 text-indigo-600 animate-spin" />}>
                <VerifyEmailContent />
            </Suspense>
        </div>
    );
}
