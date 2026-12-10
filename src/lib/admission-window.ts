export type AdmissionWindowPhase = "not_started" | "regular" | "late" | "closed";

export interface AdmissionTemplateWindowInput {
  isActive?: boolean | null;
  applicationFee?: string | number | null;
  lateFee?: string | number | null;
  startDate?: Date | string | null;
  endDate?: Date | string | null;
  lateEndDate?: Date | string | null;
}

export interface AdmissionFeeComputation {
  phase: AdmissionWindowPhase;
  isOpen: boolean;
  isLate: boolean;
  baseFee: number;
  lateFee: number;
  effectiveFee: number;
  regularEndDate: string | null;
  lateEndDate: string | null;
  effectiveClosingDate: string | null;
  closedReason: string | null;
}

function toNumber(val: string | number | null | undefined): number {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val === "string") {
    const parsed = Number.parseFloat(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function toDate(val: Date | string | null | undefined): Date | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Computes whether an admission form template is open, in its regular or late window,
 * or closed, along with the effective application fee (base + late fee when in late window).
 */
export function computeAdmissionFeeAndWindow(
  template: AdmissionTemplateWindowInput,
  options?: {
    now?: Date;
    feeStructureTotal?: number | null;
    globalClosed?: boolean;
    globalClosedMessage?: string | null;
  }
): AdmissionFeeComputation {
  const now = options?.now ?? new Date();
  const templateAppFee = toNumber(template.applicationFee);
  const structureTotal = toNumber(options?.feeStructureTotal);
  // If the template's applicationFee has been explicitly set/reviewed (> 0), prefer it;
  // otherwise fall back to the linked fee structure total.
  const baseFee = templateAppFee > 0 ? templateAppFee : structureTotal;
  const configuredLateFee = Math.max(0, toNumber(template.lateFee));

  const startDate = toDate(template.startDate);
  const endDate = toDate(template.endDate);
  const lateEndDate = toDate(template.lateEndDate);

  // Use end-of-day (23:59:59.999) when a date is stored at midnight (00:00:00)
  // so selecting a closing date includes that full calendar day.
  const normalizeDeadline = (d: Date | null): Date | null => {
    if (!d) return null;
    if (d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0) {
      const eod = new Date(d);
      eod.setHours(23, 59, 59, 999);
      return eod;
    }
    return d;
  };

  const effectiveRegularEnd = normalizeDeadline(endDate);
  const effectiveLateEnd = normalizeDeadline(lateEndDate);
  const effectiveClosing =
    effectiveLateEnd && (!effectiveRegularEnd || effectiveLateEnd > effectiveRegularEnd)
      ? effectiveLateEnd
      : effectiveRegularEnd;

  const baseResult = {
    baseFee: Number(baseFee.toFixed(2)),
    regularEndDate: endDate ? endDate.toISOString() : null,
    lateEndDate: lateEndDate ? lateEndDate.toISOString() : null,
    effectiveClosingDate: effectiveClosing ? effectiveClosing.toISOString() : null,
  };

  if (options?.globalClosed) {
    return {
      ...baseResult,
      phase: "closed",
      isOpen: false,
      isLate: false,
      lateFee: 0,
      effectiveFee: baseResult.baseFee,
      closedReason:
        options.globalClosedMessage?.trim() ||
        "The admission application portal has been closed by the Office of the Registrar.",
    };
  }

  if (template.isActive === false) {
    return {
      ...baseResult,
      phase: "closed",
      isOpen: false,
      isLate: false,
      lateFee: 0,
      effectiveFee: baseResult.baseFee,
      closedReason: "Applications for this programme are currently closed.",
    };
  }

  if (startDate && now < startDate) {
    return {
      ...baseResult,
      phase: "not_started",
      isOpen: false,
      isLate: false,
      lateFee: 0,
      effectiveFee: baseResult.baseFee,
      closedReason: `Applications open on ${startDate.toLocaleDateString("en-NG", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })}.`,
    };
  }

  if (effectiveRegularEnd && now <= effectiveRegularEnd) {
    return {
      ...baseResult,
      phase: "regular",
      isOpen: true,
      isLate: false,
      lateFee: 0,
      effectiveFee: baseResult.baseFee,
      closedReason: null,
    };
  }

  if (effectiveLateEnd && now <= effectiveLateEnd) {
    return {
      ...baseResult,
      phase: "late",
      isOpen: true,
      isLate: true,
      lateFee: Number(configuredLateFee.toFixed(2)),
      effectiveFee: Number((baseResult.baseFee + configuredLateFee).toFixed(2)),
      closedReason: null,
    };
  }

  if (effectiveClosing && now > effectiveClosing) {
    return {
      ...baseResult,
      phase: "closed",
      isOpen: false,
      isLate: false,
      lateFee: 0,
      effectiveFee: baseResult.baseFee,
      closedReason: "The application closing date has passed.",
    };
  }

  // No dates configured — treat as open in regular window
  return {
    ...baseResult,
    phase: "regular",
    isOpen: true,
    isLate: false,
    lateFee: 0,
    effectiveFee: baseResult.baseFee,
    closedReason: null,
  };
}
