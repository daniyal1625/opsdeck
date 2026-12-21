import { describe, expect, it } from "vitest";
import { ticketRef } from "@/lib/format";

describe("ticket references", () => {
  it("derives a stable uppercase reference from the trailing UUID hex", () => {
    expect(ticketRef("b0000000-0000-4000-8000-000000000001")).toBe("TKT-000001");
    expect(ticketRef("ea0c0f61-b6d3-4291-aa87-57aff5f482b7")).toBe("TKT-F482B7");
  });

  it("keeps seeded ticket references distinct", () => {
    const refs = Array.from({ length: 9 }, (_, index) =>
      ticketRef(`b0000000-0000-4000-8000-00000000000${index + 1}`),
    );
    expect(new Set(refs).size).toBe(9);
  });
});
