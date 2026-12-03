import { describe, expect, it } from "vitest";
import { addVersionSchema } from "./addVersionSchema";


describe("addVersionSchema", () => {
  it("keeps explicit parent version indices and maps an empty choice to zero", () => {
    expect(addVersionSchema.parse({ fatherVersionIndex: "", motherVersionIndex: 7 })).toEqual({
      fatherVersionIndex: 0,
      motherVersionIndex: 7,
    });
  });

  it("rejects negative and fractional parent indices", () => {
    for (const fatherVersionIndex of [-1, 1.5]) {
      expect(addVersionSchema.safeParse({ fatherVersionIndex, motherVersionIndex: 0 }).success)
        .toBe(false);
    }
  });
});
