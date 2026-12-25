// @vitest-environment jsdom
import type { ComponentProps } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import zh from "../../../locales/zh-CN/index.json";
import { ShieldedTaskNavigation } from "./ShieldedTaskNavigation";

const i18n = createInstance();
beforeAll(async () => {
  await i18n.init({
    lng: "zh-CN",
    interpolation: { escapeValue: false },
    resources: { "zh-CN": { translation: zh } },
  });
});
afterEach(cleanup);

function renderNavigation(props: Partial<ComponentProps<typeof ShieldedTaskNavigation>> = {}) {
  const onActionChange = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <ShieldedTaskNavigation
        action="fund"
        busy={false}
        symbol="DEEP"
        claimablePeriods={0}
        walletStart="shield"
        inheritanceStart="fund"
        onActionChange={onActionChange}
        {...props}
      />
    </I18nextProvider>,
  );
  return { onActionChange, navigation: screen.getByRole("navigation", { name: "资产与预算" }) };
}

describe("ShieldedTaskNavigation", () => {
  it("lists only the current purpose's tasks and marks the current one", () => {
    const { onActionChange, navigation } = renderNavigation();
    expect(
      within(navigation)
        .getAllByRole("button")
        .map((button) => [button.textContent, button.getAttribute("aria-expanded")]),
    ).toEqual([
      ["私密资产", "false"],
      ["子女预算", "true"],
      ["存入", null],
      ["领取", null],
      ["私密家书", "false"],
    ]);
    const tasks = within(navigation).getByRole("group", { name: "子女预算" });
    expect(within(tasks).getByRole("button", { name: "存入" }).getAttribute("aria-current")).toBe("true");
    const claim = within(tasks).getByRole("button", { name: "领取" });
    expect(claim.getAttribute("aria-current")).toBeNull();
    fireEvent.click(claim);
    expect(onActionChange).toHaveBeenCalledExactlyOnceWith("claim");
  });

  it("opens each purpose on the task it most likely starts with", () => {
    const { onActionChange, navigation } = renderNavigation({ walletStart: "privateTransfer" });
    fireEvent.click(within(navigation).getByRole("button", { name: "私密资产" }));
    fireEvent.click(within(navigation).getByRole("button", { name: "私密家书" }));
    // The current purpose is already open, so its heading changes nothing.
    fireEvent.click(within(navigation).getByRole("button", { name: "子女预算" }));
    expect(onActionChange.mock.calls).toEqual([["privateTransfer"], ["writeLetter"]]);
  });

  it("lists the letter tasks while one of them is open", () => {
    const { navigation } = renderNavigation({ action: "letterInbox", inheritanceStart: "claim" });
    const letters = within(navigation).getByRole("group", { name: "私密家书" });
    expect(within(letters).getAllByRole("button").map((button) => button.textContent)).toEqual(["写信", "信箱"]);
    expect(within(letters).getByRole("button", { name: "信箱" }).getAttribute("aria-current")).toBe("true");
  });

  it("counts claimable periods on the claim task without changing its name", () => {
    renderNavigation({ claimablePeriods: 3 });
    const claim = screen.getByRole("button", { name: "领取" });
    expect(claim.textContent).toBe("领取3");
    expect(document.getElementById(claim.getAttribute("aria-describedby")!)?.textContent).toBe(
      "领取期次 3",
    );
    expect(screen.getByRole("button", { name: "子女预算" }).textContent).toBe("子女预算");
  });

  it("keeps the count in sight while the claim task is folded away", () => {
    renderNavigation({ action: "shield", claimablePeriods: 3 });
    const budgets = screen.getByRole("button", { name: "子女预算" });
    expect(screen.queryByRole("button", { name: "领取" })).toBeNull();
    expect(budgets.textContent).toBe("子女预算3");
    expect(document.getElementById(budgets.getAttribute("aria-describedby")!)?.textContent).toBe(
      "领取期次 3",
    );
  });

  it("keeps every purpose and task disabled while an operation runs", () => {
    const { navigation } = renderNavigation({ busy: true });
    expect(
      within(navigation)
        .getAllByRole("button")
        .every((button) => (button as HTMLButtonElement).disabled),
    ).toBe(true);
  });
});
