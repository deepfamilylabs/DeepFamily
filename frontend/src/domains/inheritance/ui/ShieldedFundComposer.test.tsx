// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { createRef } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import zh from "../../../locales/zh-CN/index.json";
import { listShieldedFundingHeirs } from "../model/shieldedFundingOptions";
import { ShieldedFundComposer, type ShieldedFundComposerProps } from "./ShieldedFundComposer";
import type { ShieldedRecipientCredentialsFormHandle } from "./ShieldedRecipientCredentialsForm";

const i18n = createInstance();
beforeAll(async () => {
  await i18n.init({
    lng: "zh-CN",
    interpolation: { escapeValue: false },
    resources: { "zh-CN": { translation: zh } },
  });
});
afterEach(cleanup);

const child = { personHash: "0x" + "12".repeat(32), identitySuiteId: 2, label: "Child" };
const wallet = {
  notes: [], policies: [], templates: [], claims: [], parentVersions: [1], children: [], toBlock: 1, blockHash: "hash",
};

function composer(overrides: Partial<ShieldedFundComposerProps> = {}) {
  return (
    <I18nextProvider i18n={i18n}>
      <ShieldedFundComposer
        titleId="fund"
        symbol="DEEP"
        decimals={0}
        busy={false}
        wallet={wallet}
        identityReady
        heirs={[child]}
        parentChoice="self"
        onParentChoiceChange={vi.fn()}
        otherParentInput=""
        onOtherParentInputChange={vi.fn()}
        onOtherParentLookup={vi.fn()}
        otherParentLoaded={false}
        parentVersions={[1]}
        policies={[]}
        entry="privateIndependent"
        onEntryChange={vi.fn()}
        policyHandle=""
        onPolicyChange={vi.fn()}
        rootVersion="1"
        onRootVersionChange={vi.fn()}
        personHash=""
        onPersonHashChange={vi.fn()}
        amount=""
        onAmountChange={vi.fn()}
        periodDays="30"
        onPeriodDaysChange={vi.fn()}
        periods="1"
        onPeriodsChange={vi.fn()}
        entryReady={false}
        code=""
        onCodeChange={vi.fn()}
        recipientMatches={false}
        recipientMismatch={false}
        recipientInputMethod="receiveCode"
        onRecipientInputMethodChange={vi.fn()}
        recipientFormRef={createRef<ShieldedRecipientCredentialsFormHandle>()}
        findRecipientIdentities={vi.fn()}
        onGenerateRecipientCode={vi.fn()}
        {...overrides}
      />
    </I18nextProvider>
  );
}

const CHILD_STEP = "选择子女";
const RULE_STEP = "预算安排";
const ENTRY_STEP = "存入方式";
/** The header names its step and, once closed and finished, what was chosen. */
function stepHeader(name: string) {
  return within(screen.getByRole("group", { name })).getByRole("button", {
    name: new RegExp(`^${name}`),
  });
}
function openSteps() {
  return [CHILD_STEP, RULE_STEP, ENTRY_STEP].filter(
    (name) => stepHeader(name).getAttribute("aria-expanded") === "true",
  );
}

describe("guided steps", () => {
  it("shows one step at a time and moves on only once it is finished", () => {
    const { rerender } = render(composer());
    expect(openSteps()).toEqual([CHILD_STEP]);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect((screen.getByRole("button", { name: "继续" }) as HTMLButtonElement).disabled).toBe(true);

    rerender(composer({ personHash: child.personHash }));
    // Choosing an option never moves the form by itself, so arrow keys can walk the choices.
    expect(openSteps()).toEqual([CHILD_STEP]);
    fireEvent.click(screen.getByRole("button", { name: "继续" }));
    expect(openSteps()).toEqual([RULE_STEP]);
    expect(document.activeElement).toBe(stepHeader(RULE_STEP));
    expect(stepHeader(CHILD_STEP).textContent).toContain("Child · 0x12121212…12121212");
    expect((screen.getByRole("button", { name: "继续" }) as HTMLButtonElement).disabled).toBe(true);

    rerender(composer({ personHash: child.personHash, ruleSummary: "12 期 · 每 30 天 10 DEEP" }));
    fireEvent.click(screen.getByRole("button", { name: "继续" }));
    expect(openSteps()).toEqual([ENTRY_STEP]);
    expect(stepHeader(RULE_STEP).textContent).toContain("12 期 · 每 30 天 10 DEEP");
    // The receipt confirms, so the last step has nothing to continue to.
    expect(screen.queryByRole("button", { name: "继续" })).toBeNull();
  });

  it("lets any step be opened and keeps what was typed in a closed one", () => {
    render(composer());
    fireEvent.click(stepHeader(RULE_STEP));
    const interval = screen.getByRole("button", { name: /^领取周期/ });
    fireEvent.click(interval);
    fireEvent.click(screen.getByRole("option", { name: "自定义天数" }));
    expect(screen.getByRole("textbox", { name: "自定义天数" })).toBeTruthy();
    fireEvent.click(stepHeader(ENTRY_STEP));
    expect(screen.queryByRole("textbox", { name: "自定义天数" })).toBeNull();
    fireEvent.click(stepHeader(RULE_STEP));
    expect(screen.getByRole("textbox", { name: "自定义天数" })).toBeTruthy();
  });

  it("opens a returning draft at what it still needs", () => {
    render(composer({ personHash: child.personHash, ruleSummary: "12 期" }));
    expect(openSteps()).toEqual([ENTRY_STEP]);
  });

  it("goes back to the first step when a refresh ends the child's eligibility", () => {
    const draft = { personHash: child.personHash, ruleSummary: "12 期" };
    const { rerender } = render(composer(draft));
    // A wallet that is being read again says nothing about the child.
    rerender(composer({ ...draft, wallet: null, heirs: [] }));
    expect(openSteps()).toEqual([ENTRY_STEP]);
    rerender(composer({ ...draft, heirs: [] }));
    expect(openSteps()).toEqual([CHILD_STEP]);
    expect(screen.getByText("没有符合条件的子女")).toBeTruthy();
  });
});

describe("parent version", () => {
  it("is not asked for while the parent has a single one", () => {
    render(composer());
    expect(screen.queryByRole("button", { name: /^父母人物版本/ })).toBeNull();
    expect(screen.getByRole("radio", { name: /Child/ })).toBeTruthy();
  });

  it("is asked for before the children when there are several, or when a refresh replaced it", () => {
    const { rerender } = render(composer({ parentVersions: [2, 1], rootVersion: "", heirs: [] }));
    expect(screen.getByRole("button", { name: /^父母人物版本/ })).toBeTruthy();
    expect(screen.getByText("选择版本后，列出该版本已确认的子女。")).toBeTruthy();
    rerender(composer({ parentVersions: [2], rootVersion: "1", heirs: [] }));
    expect(screen.getByRole("button", { name: /^父母人物版本/ }).textContent).toBe("第1版");
  });
});

describe("funding entry", () => {
  const ready = { personHash: child.personHash, ruleSummary: "12 期" };

  it("shows the recommended entry and unfolds the others on request", () => {
    const onEntryChange = vi.fn();
    render(composer({ ...ready, onEntryChange }));
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect((screen.getByRole("radio", { name: "私密（独立密钥）" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "其他存入方式" }));
    expect(screen.getAllByRole("radio").map((radio) => radio.getAttribute("aria-label"))).toEqual([
      "私密（独立密钥）", "私密（身份凭据）", "公开预算",
    ]);
    fireEvent.click(screen.getByRole("radio", { name: "公开预算" }));
    expect(onEntryChange).toHaveBeenCalledWith("public");
  });

  it("offers no other entry when the arrangement fixes it", () => {
    render(composer({ ...ready, entry: "public", entryReady: true, templateHandle: "template:1" }));
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect(screen.getByRole("radio", { name: "公开预算" }).matches(":disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "其他存入方式" })).toBeNull();
    expect(screen.getByText("追加预算沿用原存入方式和接收密钥。")).toBeTruthy();
  });
});

describe("public funding", () => {
  it("keeps an eligible child selectable when the payer uses a different suite", () => {
    const eligible = { ...child, rootVersionIndex: 1, eligible: true };
    const heirs = listShieldedFundingHeirs(
      { children: [eligible] }, "1", new Map([[child.personHash, "Child"]]),
    );
    render(composer({ entry: "public", personHash: child.personHash, heirs }));
    fireEvent.click(stepHeader(CHILD_STEP));
    expect((screen.getByRole("radio", { name: /Child/ }) as HTMLInputElement).checked).toBe(true);
  });
});

describe("qualifying parent", () => {
  const other = { parentChoice: "other" as const, parentVersions: [], heirs: [], rootVersion: "" };

  it("starts from the user's own children and offers another parent beside the way on", () => {
    const onParentChoiceChange = vi.fn();
    render(composer({ onParentChoiceChange }));
    expect(screen.queryByLabelText("父母人物哈希")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "为其他人的子女存入" }));
    expect(onParentChoiceChange).toHaveBeenCalledWith("other");
  });

  it("asks for a lookup before another person's versions and children", () => {
    const onParentChoiceChange = vi.fn();
    render(composer({ ...other, onParentChoiceChange }));
    expect(screen.getByLabelText("父母人物哈希")).toBeTruthy();
    expect((screen.getByRole("button", { name: "查找" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /^父母人物版本/ })).toBeNull();
    expect(screen.queryByText("本人在当前网络没有人物版本，可改选其他人物。")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "改为我的子女" }));
    expect(onParentChoiceChange).toHaveBeenCalledWith("self");
  });

  it("offers the looked-up parent's versions and shows a lookup error beside the hash", () => {
    render(composer({
      ...other,
      otherParentInput: "0x" + "34".repeat(32),
      otherParentLoaded: true,
      otherParentError: "未找到该人物，请核对人物哈希。",
      parentLabel: "Grandparent",
      parentVersions: [3, 1],
    }));
    const input = screen.getByLabelText("父母人物哈希");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(input.getAttribute("aria-describedby")!)?.textContent).toBe(
      "未找到该人物，请核对人物哈希。",
    );
    expect(screen.getByRole("status", { name: "" }).textContent).toContain("Grandparent");
    expect(screen.getByRole("button", { name: /^父母人物版本/ })).toBeTruthy();
  });
});

describe("custom budget period validation", () => {
  function renderDays(periodDays: string) {
    render(composer({ periodDays }));
    fireEvent.click(stepHeader(RULE_STEP));
    return screen.getByRole("textbox", { name: "自定义天数" });
  }

  it.each(["", "0", "1.5", "4294967296"])(
    "explains invalid day count %s beside the field",
    (value) => {
      const input = renderDays(value);
      expect(input.getAttribute("aria-invalid")).toBe("true");
      const description = document.getElementById(input.getAttribute("aria-describedby")!);
      expect(description?.textContent).toBe("请输入有效的正整数天数。");
    },
  );

  it("accepts a whole custom interval without an error", () => {
    const input = renderDays("12");
    expect(input.getAttribute("aria-invalid")).toBe("false");
    expect(input.getAttribute("aria-describedby")).toBeNull();
  });
});
