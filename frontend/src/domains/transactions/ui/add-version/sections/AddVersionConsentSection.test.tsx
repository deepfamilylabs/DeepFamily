// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AddVersionConsents } from "../model/addVersionTypes";
import { AddVersionConsentSection } from "./AddVersionConsentSection";

const t = (_key: string, fallback?: string) => fallback ?? _key;

const consents: AddVersionConsents = {
  hash: false,
  legal: false,
  passphrase: false,
};

afterEach(cleanup);

describe("AddVersionConsentSection", () => {
  it("renders exactly the three universal confirmations", () => {
    render(
      <AddVersionConsentSection
        t={t as any}
        consents={consents}
        consentError={null}
        onToggleConsent={vi.fn()}
      />,
    );

    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    expect(screen.getByText(/recorded publicly and permanently/i)).toBeTruthy();
    expect(screen.getByText(/relationship is accurate/i)).toBeTruthy();
    expect(screen.getByText(/try passphrases offline/i)).toBeTruthy();
  });

  it("warns about an empty identity passphrase", () => {
    render(
      <AddVersionConsentSection
        t={t as any}
        consents={consents}
        consentError={null}
        onToggleConsent={vi.fn()}
      />,
    );

    expect(screen.getByText(/leaving the passphrase empty makes that check easier/i)).toBeTruthy();
  });

  it("reports the toggled consent key", () => {
    const onToggleConsent = vi.fn();
    render(
      <AddVersionConsentSection
        t={t as any}
        consents={consents}
        consentError={null}
        onToggleConsent={onToggleConsent}
      />,
    );

    fireEvent.click(screen.getByText(/try passphrases offline/i));
    expect(onToggleConsent.mock.calls).toEqual([["passphrase"]]);
  });
});
