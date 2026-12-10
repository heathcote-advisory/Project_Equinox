import { describe, expect, it, vi } from "vitest";
import { createPortfolioService } from "./portfolio";
import type { PortfolioRepository } from "./ports";

function fakeRepository() {
  return {
    createInvestment: vi.fn(async () => ({ id: "investment-a" })),
    editInvestment: vi.fn(async () => ({ id: "investment-a" })),
    getInvestmentMetadata: vi.fn(),
    getInvestmentChoices: vi.fn(),
    closeInvestment: vi.fn(async () => ({ id: "investment-a" })),
    updateCloseDate: vi.fn(async () => ({ id: "investment-a" })),
    reopenInvestment: vi.fn(async () => ({ id: "investment-a" })),
    deleteInvestment: vi.fn(async () => ({ id: "investment-a" })),
    recordExternalAction: vi.fn(async () => ({ id: "action-a" })),
    editExternalAction: vi.fn(async () => ({ id: "action-a" })),
    deleteExternalAction: vi.fn(async () => {}),
    recordTransfer: vi.fn(async () => ({ id: "action-b" })),
    editTransfer: vi.fn(async () => ({ id: "action-b" })),
    deleteTransfer: vi.fn(async () => {}),
    recordValuationMark: vi.fn(async () => ({ id: "mark-a", asOfDate: "2026-03-01", grossValue: "1.00", debt: "0.00" })),
    replaceValuationMark: vi.fn(async () => ({ id: "mark-a", asOfDate: "2026-03-01", grossValue: "1.00", debt: "2.00" })),
    editValuationMark: vi.fn(async () => ({ id: "mark-a", asOfDate: "2026-03-01", grossValue: "1.00", debt: "2.00" })),
    deleteValuationMark: vi.fn(async () => {}),
    saveValuationBatch: vi.fn(async () => []),
    getEligibleInvestments: vi.fn(async () => []),
    getInvestments: vi.fn(async () => []),
    getLatestValuationMarks: vi.fn(async () => []),
    getValuationContext: vi.fn(async () => ({ existing: null, previous: null })),
    getInvestmentHistory: vi.fn(async () => ({ movements: [], marks: [
      { id: "mark-a", asOfDate: "2026-03-01", grossValue: "1.00", debt: "2.00" },
    ] })),
  } satisfies PortfolioRepository;
}

describe("portfolio application service", () => {
  it("validates metadata and normalizes associations without financial commands", async () => {
    const repository = fakeRepository();
    const service = createPortfolioService(repository);
    expect(() => service.createInvestment({ householdId: "home", name: "  ", ownerIds: ["a"] })).toThrow("invalid_name");
    expect(() => service.editInvestment({ householdId: "home", investmentId: "investment-a", name: "Sample", ownerIds: [] })).toThrow("owners_required");
    expect(() => service.closeInvestment("home", "investment-a", "2026-02-30")).toThrow("invalid_date");
    expect(() => service.updateCloseDate("home", "investment-a", "2026-02-30")).toThrow("invalid_date");
    expect(repository.createInvestment).not.toHaveBeenCalled();
    expect(repository.editInvestment).not.toHaveBeenCalled();
    expect(repository.closeInvestment).not.toHaveBeenCalled();
    expect(repository.updateCloseDate).not.toHaveBeenCalled();
    await service.editInvestment({ householdId: "home", investmentId: "investment-a", name: "  Renamed  ",
      ownerIds: ["a", "b", "a"], groupIds: ["group", "group"], assetClassId: null });
    expect(repository.editInvestment).toHaveBeenCalledWith({ householdId: "home", investmentId: "investment-a", name: "Renamed",
      ownerIds: ["a", "b"], groupIds: ["group"], assetClassId: null });
    expect(repository.recordExternalAction).not.toHaveBeenCalled();
    expect(repository.recordValuationMark).not.toHaveBeenCalled();
  });
  it("validates valuation date corrections and preserves negative derived equity", async () => {
    const repository = fakeRepository();
    const service = createPortfolioService(repository);
    await expect(service.editValuationMark({ householdId: "home", investmentId: "investment-a",
      originalAsOfDate: "2026-09-01", asOfDate: "2026-09-02", grossValue: "10", debt: "20" }))
      .resolves.toMatchObject({ id: "mark-a" });
    expect(repository.editValuationMark).toHaveBeenCalledWith(expect.objectContaining({
      originalAsOfDate: "2026-09-01", asOfDate: "2026-09-02", grossValue: "10.00", debt: "20.00",
    }));
    expect(() => service.editValuationMark({ householdId: "home", investmentId: "investment-a",
      originalAsOfDate: "2026-02-30", asOfDate: "2026-09-02", grossValue: "10", debt: "20" })).toThrow();
  });
  it("validates commands before touching persistence and keeps exact day/cent values", async () => {
    const repository = fakeRepository();
    const service = createPortfolioService(repository);
    expect(() => service.createInvestment({ householdId: "home", name: "Sample", ownerIds: [] })).toThrow();
    expect(repository.createInvestment).not.toHaveBeenCalled();
    await service.createInvestment({ householdId: "home", name: "Sample", ownerIds: ["owner-a", "owner-a"] });
    expect(repository.createInvestment).toHaveBeenCalledWith({
      householdId: "home", name: "Sample", ownerIds: ["owner-a"],
    });
    expect(() => service.recordExternalAction({ householdId: "home", investmentId: "investment-a",
      kind: "contribution", effectiveDate: "2026-02-30", amount: "1.00" })).toThrow();
    expect(() => service.recordExternalAction({ householdId: "home", investmentId: "investment-a",
      kind: "contribution", effectiveDate: "2026-03-01", amount: "1.001" })).toThrow();
    expect(repository.recordExternalAction).not.toHaveBeenCalled();
    await service.recordExternalAction({ householdId: "home", investmentId: "investment-a",
      kind: "contribution", effectiveDate: "2026-03-01", amount: "1.5" });
    expect(repository.recordExternalAction).toHaveBeenCalledWith(expect.objectContaining({
      effectiveDate: "2026-03-01", amount: "1.50",
    }));
  });

  it("keeps transfer and mark semantics distinct and derives negative net value", async () => {
    const repository = fakeRepository();
    const service = createPortfolioService(repository);
    expect(() => service.recordTransfer({ householdId: "home", sourceInvestmentId: "same",
      destinationInvestmentId: "same", effectiveDate: "2026-03-01", amount: "2.00" })).toThrow();
    expect(repository.recordTransfer).not.toHaveBeenCalled();
    await service.recordTransfer({ householdId: "home", sourceInvestmentId: "source",
      destinationInvestmentId: "destination", effectiveDate: "2026-03-01", amount: "2" });
    expect(repository.recordTransfer).toHaveBeenCalledWith(expect.objectContaining({ amount: "2.00" }));
    await service.recordValuationMark({ householdId: "home", investmentId: "source",
      asOfDate: "2026-03-01", grossValue: "0", debt: "1.01" });
    expect(repository.recordValuationMark).toHaveBeenCalledWith(expect.objectContaining({
      grossValue: "0.00", debt: "1.01",
    }));
    await service.replaceValuationMark({ householdId: "home", investmentId: "source",
      asOfDate: "2026-03-01", grossValue: "1", debt: "2" });
    expect(repository.replaceValuationMark).toHaveBeenCalledWith(expect.objectContaining({
      grossValue: "1.00", debt: "2.00",
    }));
    expect(() => service.replaceValuationMark({ householdId: "home", investmentId: "source",
      asOfDate: "2026-03-01" })).toThrow();
    const history = await service.getInvestmentHistory("home", "source");
    expect(history.marks[0].netValue).toBe("-1.00");
    expect(history.movements).toEqual([]);
  });

  it("allows explicit clearing of nullable valuation provenance", async () => {
    const repository = fakeRepository();
    const service = createPortfolioService(repository);
    await service.replaceValuationMark({ householdId: "home", investmentId: "investment-a",
      asOfDate: "2026-03-01", source: null, sourceReference: null, notes: null });
    expect(repository.replaceValuationMark).toHaveBeenCalledWith(expect.objectContaining({
      source: null, sourceReference: null, notes: null,
    }));
  });

  it("validates corrections and the whole batch before calling persistence", async () => {
    const repository = fakeRepository();
    const service = createPortfolioService(repository);
    expect(() => service.editExternalAction({ householdId: "home", actionId: "a", investmentId: "i",
      kind: "withdrawal", effectiveDate: "2026-02-30", amount: "1" })).toThrowError(expect.objectContaining({ code: "invalid_date" }));
    expect(() => service.editTransfer({ householdId: "home", actionId: "t", sourceInvestmentId: "i",
      destinationInvestmentId: "i", effectiveDate: "2026-03-01", amount: "1" })).toThrowError(expect.objectContaining({ code: "invalid_transfer" }));
    expect(() => service.saveValuationBatch({ householdId: "home", asOfDate: "2026-03-01", rows: [
      { operation: "create", investmentId: "a", grossValue: "1" },
      { operation: "create", investmentId: "b", grossValue: "1.001" },
    ] })).toThrowError(expect.objectContaining({ code: "invalid_money" }));
    expect(repository.saveValuationBatch).not.toHaveBeenCalled();
    await service.saveValuationBatch({ householdId: "home", asOfDate: "2026-03-01", rows: [
      { operation: "create", investmentId: "a", grossValue: "1" },
      { operation: "replace", investmentId: "b", debt: "2" },
    ] });
    expect(repository.saveValuationBatch).toHaveBeenCalledWith({ householdId: "home", asOfDate: "2026-03-01", rows: [
      expect.objectContaining({ operation: "create", investmentId: "a", grossValue: "1.00", debt: "0.00" }),
      expect.objectContaining({ operation: "replace", investmentId: "b", debt: "2.00" }),
    ] });
  });
});
