"use server";

import { db } from "@/db/db";
import {
  admissionFormTemplates,
  admissionApplicationsV2,
  feeStructureItems,
  systemSettings,
} from "@/db/schema";
import { eq, desc, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { logActivity } from "./audit";
import { computeAdmissionFeeAndWindow } from "@/lib/admission-window";

const PORTAL_CLOSED_KEY = "admission_portal_closed";
const PORTAL_CLOSED_MSG_KEY = "admission_portal_closed_message";

const REGISTRAR_ALLOWED_ROLES = [
  "registrar",
  "admin",
  "superadmin",
  "super_admin",
  "icitify_dev",
  "developer",
  "admission_officer",
  "admissions_officer",
];

async function requireRegistrarOrAdmin() {
  const session = await auth();
  if (!session?.user) {
    throw new Error("Unauthorized: Please log in");
  }
  const role = String((session.user as any).role || "").toLowerCase();
  const roles = (((session.user as any).roles as string[]) || []).map((r) =>
    String(r).toLowerCase()
  );
  const allowed = REGISTRAR_ALLOWED_ROLES.some(
    (r) => role === r || roles.includes(r)
  );
  if (!allowed) {
    throw new Error("Forbidden: Only the Registrar or Admin can manage admission controls.");
  }
  return session;
}

async function upsertSystemSetting(key: string, value: string, description: string) {
  const existing = await db
    .select({ id: systemSettings.id })
    .from(systemSettings)
    .where(eq(systemSettings.settingKey, key))
    .limit(1);

  if (existing.length > 0) {
    await db
      .update(systemSettings)
      .set({ settingValue: value, description })
      .where(eq(systemSettings.settingKey, key));
  } else {
    await db.insert(systemSettings).values({
      settingKey: key,
      settingValue: value,
      description,
      isSensitive: false,
    });
  }
}

export interface AdmissionPortalStatus {
  isClosed: boolean;
  closedMessage: string;
}

export async function getAdmissionPortalStatus(): Promise<AdmissionPortalStatus> {
  try {
    const rows = await db
      .select({
        key: systemSettings.settingKey,
        value: systemSettings.settingValue,
      })
      .from(systemSettings)
      .where(inArray(systemSettings.settingKey, [PORTAL_CLOSED_KEY, PORTAL_CLOSED_MSG_KEY]));

    const map = new Map(rows.map((r) => [r.key, r.value || ""]));
    const isClosed = map.get(PORTAL_CLOSED_KEY) === "true";
    const closedMessage =
      map.get(PORTAL_CLOSED_MSG_KEY)?.trim() ||
      "The admission application portal has been closed by the Office of the Registrar.";

    return { isClosed, closedMessage };
  } catch (error) {
    console.error("[getAdmissionPortalStatus] Error:", error);
    return {
      isClosed: false,
      closedMessage:
        "The admission application portal has been closed by the Office of the Registrar.",
    };
  }
}

export async function getRegistrarAdmissionOverview() {
  await requireRegistrarOrAdmin();

  const [portalStatus, templates, appCounts] = await Promise.all([
    getAdmissionPortalStatus(),
    db
      .select()
      .from(admissionFormTemplates)
      .orderBy(desc(admissionFormTemplates.createdAt)),
    db
      .select({
        templateId: admissionApplicationsV2.templateId,
        total: sql<number>`count(*)`,
      })
      .from(admissionApplicationsV2)
      .groupBy(admissionApplicationsV2.templateId),
  ]);

  const countMap = new Map<number, number>(
    appCounts.map((r) => [Number(r.templateId), Number(r.total)])
  );

  // Fetch linked fee structure totals so the Registrar sees exact base fees
  const feeStructureIds = Array.from(
    new Set(
      templates
        .map((t) => t.feeStructureId)
        .filter((id): id is number => typeof id === "number" && id > 0)
    )
  );

  const structureTotalMap = new Map<number, number>();
  if (feeStructureIds.length > 0) {
    const items = await db
      .select({
        feeStructureId: feeStructureItems.feeStructureId,
        amount: feeStructureItems.amount,
      })
      .from(feeStructureItems)
      .where(inArray(feeStructureItems.feeStructureId, feeStructureIds));

    for (const item of items) {
      const prev = structureTotalMap.get(item.feeStructureId) || 0;
      structureTotalMap.set(
        item.feeStructureId,
        prev + (Number.parseFloat(String(item.amount || "0")) || 0)
      );
    }
  }

  const enriched = templates.map((t) => {
    const structureTotal = t.feeStructureId
      ? structureTotalMap.get(t.feeStructureId) ?? 0
      : 0;
    const computed = computeAdmissionFeeAndWindow(t, {
      feeStructureTotal: structureTotal,
      globalClosed: portalStatus.isClosed,
      globalClosedMessage: portalStatus.closedMessage,
    });
    return {
      id: t.id,
      name: t.name,
      slug: t.slug,
      level: t.level,
      isActive: Boolean(t.isActive),
      feeStructureId: t.feeStructureId,
      applicationFee: Number.parseFloat(String(t.applicationFee || "0")) || 0,
      feeStructureTotal: Number(structureTotal.toFixed(2)),
      lateFee: Number.parseFloat(String(t.lateFee || "0")) || 0,
      processingFee: Number.parseFloat(String(t.processingFee || "0")) || 0,
      startDate: t.startDate ? new Date(t.startDate).toISOString() : null,
      endDate: t.endDate ? new Date(t.endDate).toISOString() : null,
      lateEndDate: t.lateEndDate ? new Date(t.lateEndDate).toISOString() : null,
      applicationCount: countMap.get(t.id) || 0,
      window: computed,
    };
  });

  return {
    success: true as const,
    portalStatus,
    templates: enriched,
  };
}

export async function setAdmissionPortalClosureAction(
  isClosed: boolean,
  closedMessage?: string
) {
  try {
    await requireRegistrarOrAdmin();

    const message =
      closedMessage?.trim() ||
      "The admission application portal has been closed by the Office of the Registrar.";

    await upsertSystemSetting(
      PORTAL_CLOSED_KEY,
      isClosed ? "true" : "false",
      "Master switch controlled by the Registrar to close or reopen all admission applications"
    );
    await upsertSystemSetting(
      PORTAL_CLOSED_MSG_KEY,
      message,
      "Public notice displayed when the admission application portal is closed"
    );

    await logActivity(
      isClosed ? "close_admission_portal" : "reopen_admission_portal",
      "admission",
      undefined,
      { isClosed, closedMessage: message }
    );

    revalidatePath("/admin/registrar");
    revalidatePath("/admission");
    revalidatePath("/applicant");
    revalidatePath("/admin/admission");
    revalidatePath("/admin/admission/forms");

    return { success: true, isClosed, closedMessage: message };
  } catch (error: any) {
    console.error("[setAdmissionPortalClosureAction] Error:", error);
    return {
      success: false,
      error: error?.message || "Failed to update admission portal status",
    };
  }
}

export async function toggleAdmissionTemplateStatusAction(
  templateId: number,
  isActive: boolean
) {
  try {
    await requireRegistrarOrAdmin();

    const [tpl] = await db
      .select({ id: admissionFormTemplates.id, name: admissionFormTemplates.name, slug: admissionFormTemplates.slug })
      .from(admissionFormTemplates)
      .where(eq(admissionFormTemplates.id, templateId))
      .limit(1);

    if (!tpl) {
      return { success: false, error: "Admission form template not found." };
    }

    await db
      .update(admissionFormTemplates)
      .set({ isActive })
      .where(eq(admissionFormTemplates.id, templateId));

    await logActivity(
      isActive ? "reopen_admission_template" : "close_admission_template",
      "admission_template",
      templateId,
      { name: tpl.name, isActive }
    );

    revalidatePath("/admin/registrar");
    revalidatePath("/admission");
    revalidatePath(`/admission/${tpl.slug}`);
    revalidatePath("/applicant");
    revalidatePath("/admin/admission/forms");

    return { success: true };
  } catch (error: any) {
    console.error("[toggleAdmissionTemplateStatusAction] Error:", error);
    return {
      success: false,
      error: error?.message || "Failed to toggle admission form status",
    };
  }
}

export interface ReviewAdmissionTemplateFeesInput {
  templateId: number;
  applicationFee: number;
  lateFee: number;
  endDate: string; // YYYY-MM-DD or ISO
  lateEndDate?: string | null; // YYYY-MM-DD or ISO or empty
}

export async function reviewAdmissionTemplateFeesAction(
  input: ReviewAdmissionTemplateFeesInput
) {
  try {
    await requireRegistrarOrAdmin();

    const appFeeNum = Number(input.applicationFee);
    const lateFeeNum = Number(input.lateFee);

    if (!Number.isFinite(appFeeNum) || appFeeNum < 0) {
      return { success: false, error: "Application fee must be a valid non-negative amount." };
    }
    if (!Number.isFinite(lateFeeNum) || lateFeeNum < 0) {
      return { success: false, error: "Late application fee must be a valid non-negative amount." };
    }

    const parsedEnd = new Date(input.endDate);
    if (Number.isNaN(parsedEnd.getTime())) {
      return { success: false, error: "Regular closing date is invalid." };
    }

    let parsedLateEnd: Date | null = null;
    if (input.lateEndDate && input.lateEndDate.trim() !== "") {
      parsedLateEnd = new Date(input.lateEndDate);
      if (Number.isNaN(parsedLateEnd.getTime())) {
        return { success: false, error: "Late application closing date is invalid." };
      }
      if (parsedLateEnd < parsedEnd) {
        return {
          success: false,
          error: "Late application closing date cannot be earlier than the regular closing date.",
        };
      }
    }

    const [tpl] = await db
      .select()
      .from(admissionFormTemplates)
      .where(eq(admissionFormTemplates.id, input.templateId))
      .limit(1);

    if (!tpl) {
      return { success: false, error: "Admission form template not found." };
    }

    await db
      .update(admissionFormTemplates)
      .set({
        applicationFee: appFeeNum.toFixed(2),
        lateFee: lateFeeNum.toFixed(2),
        endDate: parsedEnd,
        lateEndDate: parsedLateEnd,
      })
      .where(eq(admissionFormTemplates.id, input.templateId));

    // Keep linked feeStructureItems in sync when there is a single primary application fee item
    if (tpl.feeStructureId) {
      const items = await db
        .select()
        .from(feeStructureItems)
        .where(eq(feeStructureItems.feeStructureId, tpl.feeStructureId));

      if (items.length === 1) {
        await db
          .update(feeStructureItems)
          .set({ amount: appFeeNum.toFixed(2) })
          .where(eq(feeStructureItems.id, items[0].id));
      }
    }

    await logActivity("review_admission_fees", "admission_template", input.templateId, {
      name: tpl.name,
      previousApplicationFee: tpl.applicationFee,
      newApplicationFee: appFeeNum.toFixed(2),
      previousLateFee: tpl.lateFee,
      newLateFee: lateFeeNum.toFixed(2),
      endDate: parsedEnd.toISOString(),
      lateEndDate: parsedLateEnd ? parsedLateEnd.toISOString() : null,
    });

    revalidatePath("/admin/registrar");
    revalidatePath("/admission");
    revalidatePath(`/admission/${tpl.slug}`);
    revalidatePath("/applicant");
    revalidatePath("/admin/admission/forms");

    return { success: true };
  } catch (error: any) {
    console.error("[reviewAdmissionTemplateFeesAction] Error:", error);
    return {
      success: false,
      error: error?.message || "Failed to update admission fees and deadlines",
    };
  }
}
