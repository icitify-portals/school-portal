import { auth } from "@/auth";
import { db } from "@/db/db";
import { admissionApplicationsV2, admissionFormTemplates } from "@/db/schema";
import { eq, and, desc } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getAdmissionPortalStatus } from "@/actions/registrar-admission";
import { computeAdmissionFeeAndWindow } from "@/lib/admission-window";

export async function POST(req: Request) {
    try {
        const session = await auth();
        if (!session || !session.user || !session.user.id) {
            return new NextResponse("Unauthorized", { status: 401 });
        }

        const applicantId = parseInt(session.user.id);

        let tId: number = 0;
        const contentType = req.headers.get("content-type") || "";

        if (contentType.includes("application/json")) {
            const body = await req.json();
            tId = body.templateId || 0;
        } else if (contentType.includes("multipart/form-data") || contentType.includes("application/x-www-form-urlencoded")) {
            const formData = await req.formData();
            const templateId = formData.get("templateId");
            tId = templateId ? parseInt(templateId as string) : 0;
        }

        const portalStatus = await getAdmissionPortalStatus();

        if (!tId) {
            // No template specified — pick the first active one
            const [firstTemplate] = await db.select({ id: admissionFormTemplates.id })
                .from(admissionFormTemplates)
                .where(eq(admissionFormTemplates.isActive, true))
                .orderBy(desc(admissionFormTemplates.createdAt))
                .limit(1);
            if (!firstTemplate) {
                return new NextResponse(
                    portalStatus.isClosed ? portalStatus.closedMessage : "No active admission templates available",
                    { status: portalStatus.isClosed ? 403 : 404 }
                );
            }
            tId = firstTemplate.id;
        }

        // Check for any existing application for THIS specific template (allow resuming existing drafts/submissions)
        const existingApp = await db.query.admissionApplicationsV2.findFirst({
            where: and(
                eq(admissionApplicationsV2.applicantId, applicantId),
                eq(admissionApplicationsV2.templateId, tId)
            ),
            orderBy: [desc(admissionApplicationsV2.id)]
        });
        if (existingApp) {
            return NextResponse.json({ redirectUrl: `/applicant/application/${existingApp.id}` });
        }

        // Enforce portal closure and template window before creating a new application
        const [template] = await db.select()
            .from(admissionFormTemplates)
            .where(eq(admissionFormTemplates.id, tId))
            .limit(1);

        if (!template) {
            return new NextResponse("Admission form template not found", { status: 404 });
        }

        const windowInfo = computeAdmissionFeeAndWindow(template, {
            globalClosed: portalStatus.isClosed,
            globalClosedMessage: portalStatus.closedMessage,
        });

        if (!windowInfo.isOpen) {
            return new NextResponse(
                windowInfo.closedReason || "Admission applications are currently closed.",
                { status: 403 }
            );
        }

        // Create new application without form number (generated after full payment)
        const [result] = await db.insert(admissionApplicationsV2).values({
            templateId: tId,
            applicantId: applicantId,
            status: 'draft',
            paymentStatus: 'pending',
        });

        return NextResponse.json({ redirectUrl: `/applicant/application/${result.insertId}` });
    } catch (error: any) {
        if (error.message === 'NEXT_REDIRECT') {
            throw error;
        }
        console.error("Failed to start application:", error);
        return new NextResponse(`Failed to start application: ${error?.message || String(error)}`, { status: 500 });
    }
}
