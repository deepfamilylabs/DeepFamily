import { describe, expect, it, vi } from "vitest";
import { estimateGasLimit, parseReceiptEvents } from "./txGateway";
import { createDeepFamilyInterface } from "../../../shared/clients/contractFactory";

describe("txGateway estimateGasLimit", () => {
  it("adds 20% to the estimate and rounds up", async () => {
    await expect(estimateGasLimit(async () => 1001n)).resolves.toBe(1202n);
  });

  it("propagates an estimation failure without substituting a fixed limit", async () => {
    const error = new Error("estimate failed");
    await expect(estimateGasLimit(vi.fn().mockRejectedValue(error))).rejects.toBe(error);
    await expect(estimateGasLimit(async () => 0n)).rejects.toThrow("Invalid gas estimate");
  });
});

describe("txGateway parseReceiptEvents", () => {
  it("parses only logs for the target contract", () => {
    const eventInterface = createDeepFamilyInterface();
    const endorseEvent = eventInterface.getEvent("PersonVersionEndorsed");
    if (!endorseEvent) {
      throw new Error("PersonVersionEndorsed event ABI missing");
    }
    const log = eventInterface.encodeEventLog(endorseEvent, [
      "0x00000000000000000000000000000000000000000000000000000000000000aa",
      "0x00000000000000000000000000000000000000bb",
      2,
      0n,
      "0x00000000000000000000000000000000000000cc",
      1n,
      "0x00000000000000000000000000000000000000dd",
      1n,
      2n,
      123n,
    ]);

    const parsed = parseReceiptEvents(
      {
        logs: [
          {
            address: "0x0000000000000000000000000000000000000abc",
            topics: log.topics,
            data: log.data,
          },
          {
            address: "0x0000000000000000000000000000000000000def",
            topics: log.topics,
            data: log.data,
          },
        ],
      },
      eventInterface,
      "0x0000000000000000000000000000000000000abc",
    );

    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.name).toBe("PersonVersionEndorsed");
    expect(Number(parsed[0]?.args.versionIndex)).toBe(2);
  });
});
