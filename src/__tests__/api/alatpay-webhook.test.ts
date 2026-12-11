import { describe, expect, it, vi, beforeEach } from "vitest";

const { mockResolveOnlinePayment, mockSelectLimit } = vi.hoisted(() => ({
  mockResolveOnlinePayment: vi.fn(),
  mockSelectLimit: vi.fn(),
}));

vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: mockSelectLimit,
          orderBy: () => ({ limit: mockSelectLimit }),
        }),
      }),
    }),
    update: () => ({
      set: () => ({
        where: vi.fn().mockResolvedValue(undefined),
      }),
    }),
  },
}));

vi.mock("@/actions/bursary", () => ({
  resolveOnlinePaymentAction: mockResolveOnlinePayment,
  processPayment: vi.fn(),
}));

import { POST } from "@/app/api/webhooks/alatpay/route";

describe("POST /api/webhooks/alatpay", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("matches PAY-ADM bank transfer reference from Customer.Metadata with PascalCase Completed status", async () => {
    // 1st query (payment_transactions by PAY-ADM ref) -> none
    // 2nd query (payment_transactions by UUID) -> none
    // 3rd query (transactions by PAY-ADM ref) -> found pending admission tx
    mockSelectLimit
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 42,
          gatewayReference: "PAY-ADM-2026-555111",
          status: "pending",
          amount: "15000.00",
          gateway: "alatpay",
        },
      ]);

    mockResolveOnlinePayment.mockResolvedValueOnce({ success: true, status: "completed" });

    const req = new Request("http://localhost/api/webhooks/alatpay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        Value: {
          Data: {
            TransactionId: "alat-uuid-9999",
            Status: "Completed",
            Amount: 15000,
            Customer: {
              Email: "applicant@example.com",
              TransactionId: "alat-uuid-9999",
              Metadata: JSON.stringify({
                reference: "PAY-ADM-2026-555111",
                payment_purpose: "2026/2027 Application Exercise",
              }),
            },
          },
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockResolveOnlinePayment).toHaveBeenCalledWith(
      "PAY-ADM-2026-555111",
      "completed",
      undefined,
      true,
      "alat-uuid-9999"
    );
  });

  it("ignores non-completed statuses without resolving", async () => {
    const req = new Request("http://localhost/api/webhooks/alatpay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        Value: {
          Data: {
            TransactionId: "alat-uuid-pending",
            Status: "Pending",
            Customer: {
              Metadata: JSON.stringify({ reference: "PAY-ADM-2026-000001" }),
            },
          },
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockResolveOnlinePayment).not.toHaveBeenCalled();
  });
});
