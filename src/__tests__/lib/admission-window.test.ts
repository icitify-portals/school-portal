import { describe, expect, it } from "vitest";
import { computeAdmissionFeeAndWindow } from "@/lib/admission-window";

describe("computeAdmissionFeeAndWindow", () => {
  const baseTemplate = {
    isActive: true,
    applicationFee: "15000.00",
    lateFee: "5000.00",
    startDate: "2026-06-01T00:00:00.000Z",
    endDate: "2026-09-30T23:59:59.000Z",
    lateEndDate: "2026-10-31T23:59:59.000Z",
  };

  it("charges regular reviewed applicationFee during the regular window", () => {
    const res = computeAdmissionFeeAndWindow(baseTemplate, {
      now: new Date("2026-08-15T12:00:00.000Z"),
      feeStructureTotal: 10000,
    });
    expect(res.isOpen).toBe(true);
    expect(res.phase).toBe("regular");
    expect(res.isLate).toBe(false);
    expect(res.baseFee).toBe(15000);
    expect(res.lateFee).toBe(0);
    expect(res.effectiveFee).toBe(15000);
  });

  it("adds lateFee during the late application window", () => {
    const res = computeAdmissionFeeAndWindow(baseTemplate, {
      now: new Date("2026-10-10T12:00:00.000Z"),
    });
    expect(res.isOpen).toBe(true);
    expect(res.phase).toBe("late");
    expect(res.isLate).toBe(true);
    expect(res.baseFee).toBe(15000);
    expect(res.lateFee).toBe(5000);
    expect(res.effectiveFee).toBe(20000);
  });

  it("closes admission when Registrar activates global closure override", () => {
    const res = computeAdmissionFeeAndWindow(baseTemplate, {
      now: new Date("2026-08-15T12:00:00.000Z"),
      globalClosed: true,
      globalClosedMessage: "Admissions closed by Registrar notice.",
    });
    expect(res.isOpen).toBe(false);
    expect(res.phase).toBe("closed");
    expect(res.closedReason).toBe("Admissions closed by Registrar notice.");
  });

  it("closes admission when template isActive is false", () => {
    const res = computeAdmissionFeeAndWindow(
      { ...baseTemplate, isActive: false },
      { now: new Date("2026-08-15T12:00:00.000Z") }
    );
    expect(res.isOpen).toBe(false);
    expect(res.phase).toBe("closed");
  });

  it("closes admission after lateEndDate has passed", () => {
    const res = computeAdmissionFeeAndWindow(baseTemplate, {
      now: new Date("2026-11-05T12:00:00.000Z"),
    });
    expect(res.isOpen).toBe(false);
    expect(res.phase).toBe("closed");
  });

  it("falls back to feeStructureTotal when template applicationFee is 0", () => {
    const res = computeAdmissionFeeAndWindow(
      { ...baseTemplate, applicationFee: "0.00" },
      {
        now: new Date("2026-10-10T12:00:00.000Z"),
        feeStructureTotal: 12000,
      }
    );
    expect(res.baseFee).toBe(12000);
    expect(res.lateFee).toBe(5000);
    expect(res.effectiveFee).toBe(17000);
  });
});
