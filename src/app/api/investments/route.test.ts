import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { WorkflowError } from "@/application/errors";
vi.mock("@/app/add/entry-data", () => ({ withEntryService: vi.fn() }));
import { withEntryService } from "@/app/add/entry-data";
import { GET, POST } from "./route";

const service = { createInvestment: vi.fn(), editInvestment: vi.fn(), closeInvestment: vi.fn(),
  updateCloseDate: vi.fn(), reopenInvestment: vi.fn(),
  deleteInvestment: vi.fn(), getInvestmentChoices: vi.fn(), getInvestmentMetadata: vi.fn(), getInvestments: vi.fn() };
function post(body: unknown, origin = "http://localhost:3000") {
  return new NextRequest("http://localhost:3000/api/investments", { method: "POST",
    headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
}
const metadata = { name: "Sample investment", ownerIds: ["owner-a", "owner-b"], groupIds: ["group-a"], assetClassId: "class-a" };
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(withEntryService).mockImplementation(async (run) => run({ householdId: "home", service: service as never }));
  service.createInvestment.mockResolvedValue({ id: "investment-a" });
  service.editInvestment.mockResolvedValue({ id: "investment-a" });
  service.closeInvestment.mockResolvedValue({ id: "investment-a" });
  service.updateCloseDate.mockResolvedValue({ id: "investment-a" });
  service.reopenInvestment.mockResolvedValue({ id: "investment-a" });
  service.deleteInvestment.mockResolvedValue({ id: "investment-a" });
});
describe("investment management API", () => {
  it("accepts omitted optional groups on create/edit while rejecting malformed groups", async () => {
    for (const operation of ["create", "edit"]) {
      const response = await POST(post({ operation, investmentId: "investment-a", name: "Sample", ownerIds: ["owner-a"] }));
      expect(response.status).toBe(200);
      expect(operation === "create" ? service.createInvestment : service.editInvestment)
        .toHaveBeenCalledWith(expect.objectContaining({ ownerIds: ["owner-a"], groupIds: [] }));
    }
    for (const groupIds of [null, "group-a", [null]]) {
      expect((await POST(post({ ...metadata, operation: "create", groupIds }))).status).toBe(400);
    }
    expect((await POST(post({ operation: "create", name: "Sample" }))).status).toBe(400);
    expect(service.createInvestment).toHaveBeenCalledTimes(1);
    expect(service.editInvestment).toHaveBeenCalledTimes(1);
  });
  it("resolves household server-side and exposes stable choice identities without caching", async () => {
    service.getInvestmentChoices.mockResolvedValue({ owners: [{ id: "owner-a", label: "Owner A" }] });
    service.getInvestmentMetadata.mockResolvedValue({ id: "investment-a", ownerIds: ["owner-a"] });
    const response = await GET(new NextRequest("http://localhost:3000/api/investments?investmentId=investment-a"));
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(service.getInvestmentMetadata).toHaveBeenCalledWith("home", "investment-a");
    expect(await response.json()).toMatchObject({ choices: { owners: [{ id: "owner-a" }] } });
    const created = await POST(post({ ...metadata, operation: "create", householdId: "other" }));
    expect(created.status).toBe(200);
    expect(service.createInvestment).toHaveBeenCalledWith(expect.objectContaining({ ...metadata, householdId: "home" }));
    await POST(post({ ...metadata, operation: "edit", investmentId: "investment-a", status: "active", closedOn: null }));
    expect(service.editInvestment).toHaveBeenCalledWith(expect.objectContaining({ investmentId: "investment-a", householdId: "home" }));
    expect(service.editInvestment.mock.calls[0][0]).not.toHaveProperty("status");
  });
  it("requires explicit close confirmation and ignores metadata during closure", async () => {
    expect((await POST(post({ operation: "close", investmentId: "investment-a", closedOn: "2026-09-30" }))).status).toBe(400);
    expect(service.closeInvestment).not.toHaveBeenCalled();
    expect((await POST(post({ operation: "close", investmentId: "investment-a", closedOn: "2026-09-30", confirmed: true }))).status).toBe(200);
    expect(service.closeInvestment).toHaveBeenCalledWith("home", "investment-a", "2026-09-30");
  });
  it("requires same-origin explicit confirmation before deleting within the resolved household", async () => {
    const deletion = { operation: "delete", investmentId: "investment-a", householdId: "other" };
    expect((await POST(post({ ...deletion, confirmed: true }, "https://elsewhere.example"))).status).toBe(403);
    expect((await POST(post({ ...deletion, confirmed: "true" }))).status).toBe(400);
    expect((await POST(post({ operation: "delete", confirmed: true }))).status).toBe(400);
    expect(service.deleteInvestment).not.toHaveBeenCalled();

    const response = await POST(post({ ...deletion, confirmed: true }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, id: "investment-a" });
    expect(service.deleteInvestment).toHaveBeenCalledExactlyOnceWith("home", "investment-a");

    service.deleteInvestment.mockRejectedValue(new WorkflowError("investment_has_transfers"));
    const conflict = await POST(post({ ...deletion, confirmed: true }));
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).formError).toContain("linked transfers");
  });
  it("returns field conflicts and conceals database failures", async () => {
    service.editInvestment.mockRejectedValue(new WorkflowError("invalid_association", "ownerIds"));
    expect(await (await POST(post({ ...metadata, operation: "edit", investmentId: "investment-a" }))).json()).toMatchObject({ fieldErrors: { ownerIds: expect.any(String) } });
    service.closeInvestment.mockRejectedValue(new WorkflowError("close_date_conflict", "closedOn"));
    expect(await (await POST(post({ operation: "close", investmentId: "investment-a", closedOn: "2026-09-30", confirmed: true }))).json()).toMatchObject({ fieldErrors: { closedOn: expect.any(String) } });
    service.createInvestment.mockRejectedValue(new Error("private database details"));
    const failed = await POST(post({ ...metadata, operation: "create" }));
    expect(failed.status).toBe(503);
    expect(JSON.stringify(await failed.json())).not.toContain("private database details");
  });
  it("updates the close date and requires confirmation to reopen within the resolved household", async () => {
    const target = { investmentId: "investment-a", householdId: "other" };
    const closedOn = "2026-09-30";
    expect((await POST(post({ ...target, operation: "updateCloseDate", closedOn }))).status).toBe(200);
    expect(service.updateCloseDate).toHaveBeenCalledWith("home", "investment-a", closedOn);
    service.updateCloseDate.mockRejectedValue(new WorkflowError("close_date_conflict", "closedOn"));
    const conflict = await POST(post({ ...target, operation: "updateCloseDate", closedOn }));
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ fieldErrors: { closedOn: expect.any(String) } });

    expect((await POST(post({ ...target, operation: "reopen" }))).status).toBe(400);
    expect(service.reopenInvestment).not.toHaveBeenCalled();
    expect((await POST(post({ ...target, operation: "reopen", confirmed: true }))).status).toBe(200);
    expect(service.reopenInvestment).toHaveBeenCalledWith("home", "investment-a");
    expect(service.editInvestment).not.toHaveBeenCalled();
  });
  it("rejects foreign origins and malformed associations before calling commands", async () => {
    expect((await POST(post({ ...metadata, operation: "create" }, "https://elsewhere.example"))).status).toBe(403);
    expect((await POST(post({ ...metadata, ownerIds: "owner-a", operation: "create" }))).status).toBe(400);
    expect((await POST(post({ ...metadata, operation: "unsupported" }))).status).toBe(400);
    expect(service.createInvestment).not.toHaveBeenCalled();
  });
});
