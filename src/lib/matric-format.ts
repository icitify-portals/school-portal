const DEPT_CODE_MAP: Record<string, string> = {
    BUS: "BAM",
    BAM: "BAM",
    COM: "CSC",
    CSC: "CSC",
    ART: "AI",
    AI: "AI",
    NET: "NCC",
    NCC: "NCC",
    STA: "STA",
    STAT: "STA",
    ACC: "ACC",
};

/**
 * Normalizes any legacy FSS matriculation string (e.g. FSS/ART/2026/HND/4491,
 * FSS/BUS/2026/ND/120784, COM/FSS/IB/2026/10802) into the official FSS Ibadan standard:
 *   - ND Full-Time:       {DEPT_CODE}/FSS/IB/{YEAR}/{SERIAL}
 *   - ND Part-Time / DPP: DPP/{DEPT_CODE}/FSS/IB/{YEAR}/{SERIAL}
 *   - HND Full-Time:      HND/{DEPT_CODE}/FSS/IB/{YEAR}/{SERIAL}
 *   - HND Part-Time / DPP: DPP/HND/{DEPT_CODE}/FSS/IB/{YEAR}/{SERIAL}
 */
export function normalizeOfficialMatricNumber(
    rawMatric: string | null | undefined,
    opts?: { programmeType?: string | null; studyMode?: string | null }
): string {
    const m = String(rawMatric || "").trim();
    if (!m) return "";

    const p1 = m.match(/^FSS\/([^/]+)\/(\d{4})\/(HND|ND)\/(\d+)$/i);
    const p2 = m.match(/^FSS\/([^/]+)\/(\d{4})\/(\d+)$/i);
    const p3 = m.match(/^(DPP\/)?(HND\/)?([^/]+)\/FSS\/IB\/(\d{4})\/(\d+)$/i);

    let rawDept = "";
    let year = "";
    let serial = "";
    let isHnd = (opts?.programmeType || "").toUpperCase() === "HND";

    if (p1) {
        rawDept = p1[1].toUpperCase();
        year = p1[2];
        isHnd = p1[3].toUpperCase() === "HND" || isHnd;
        serial = p1[4];
    } else if (p2) {
        rawDept = p2[1].toUpperCase();
        year = p2[2];
        serial = p2[3];
        if (!opts?.programmeType) {
            isHnd = serial.length <= 4 && parseInt(serial, 10) < 10000;
        }
    } else if (p3) {
        isHnd = Boolean(p3[2]) || isHnd;
        rawDept = p3[3].toUpperCase();
        year = p3[4];
        serial = p3[5];
    } else {
        return m;
    }

    const dept = DEPT_CODE_MAP[rawDept] || rawDept;
    const sm = (opts?.studyMode || "").toLowerCase();
    const isPartTime = sm.includes("part") || sm.includes("dpp") || m.toUpperCase().startsWith("DPP/");

    if (isHnd) {
        return isPartTime
            ? `DPP/HND/${dept}/FSS/IB/${year}/${serial}`
            : `HND/${dept}/FSS/IB/${year}/${serial}`;
    }
    return isPartTime
        ? `DPP/${dept}/FSS/IB/${year}/${serial}`
        : `${dept}/FSS/IB/${year}/${serial}`;
}
