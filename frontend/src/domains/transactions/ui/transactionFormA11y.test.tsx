// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddVersionConsentSection } from "./add-version/sections/AddVersionConsentSection";
import { EndorseTargetForm } from "./endorse/sections/EndorseTargetForm";
import { MintConsentSection } from "./mint-nft/sections/MintConsentSection";
import { MintSupplementForm } from "./mint-nft/sections/MintSupplementForm";
import { MintTargetSection } from "./mint-nft/sections/MintTargetSection";

const t = (_key: string, fallback?: string) => fallback ?? _key;

afterEach(() => {
  cleanup();
});

describe("transaction form accessibility", () => {
  const register = (name: string) =>
    ({
      name,
      onBlur: vi.fn(),
      onChange: vi.fn(),
      ref: vi.fn(),
    }) as any;

  it("links endorse person hash format errors to the input", () => {
    render(
      <EndorseTargetForm
        t={t as any}
        personHash="not-a-hash"
        versionIndex={1}
        hashInputInvalid
        hasValidTarget={false}
        isTargetValidOnChain={false}
        versionLookup={{ personHash: null, status: "idle", versions: [], totalVersions: 0 }}
        onPersonHashChange={vi.fn()}
        onVersionIndexChange={vi.fn()}
      />,
    );

    const input = screen.getByPlaceholderText("Search by person hash");
    const alert = screen.getByRole("alert");

    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(alert.id);
    expect(alert.textContent).toContain("Person hash must be");
  });

  it("links mint target person hash format errors to the input", () => {
    render(
      <MintTargetSection
        t={t as any}
        personHash="not-a-hash"
        versionIndex={1}
        hashInputInvalid
        hasValidTarget={false}
        isCheckingStatus={false}
        identitySuiteError={null}
        versionLookup={{ personHash: null, status: "idle", versions: [], totalVersions: 0 }}
        onPersonHashChange={vi.fn()}
        onVersionIndexChange={vi.fn()}
      />,
    );

    const input = screen.getByPlaceholderText("search.versionsQuery.placeholder");
    const alert = screen.getByRole("alert");

    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(alert.id);
    expect(alert.textContent).toContain("Person hash must be");
  });

  it("links mint supplement field errors to their fields", () => {
    render(
      <MintSupplementForm
        t={t as any}
        register={register}
        errors={{
          story: { type: "validate", message: "Story is too long" } as any,
          birthPlace: { type: "validate", message: "Invalid location" } as any,
        }}
        setValue={vi.fn() as any}
        watch={((key: string) => key === "disclosureMask" ? 32 : key === "publishStory") as any}
      />,
    );

    const story = screen.getByPlaceholderText("Enter a brief life story summary...");
    const birthPlace = screen.getByPlaceholderText("e.g. Shaoxing, Zhejiang");

    expect(story.getAttribute("aria-invalid")).toBe("true");
    const hint = screen.getByText(/The full biography is public/);
    expect(story.getAttribute("aria-describedby")?.split(" ")).toEqual([hint.id, "mint-nft-story-error"]);
    expect(screen.getByText("Story is too long").getAttribute("role")).toBe("alert");

    expect(birthPlace.getAttribute("aria-invalid")).toBe("true");
    const locationError = screen.getByText("Invalid location");
    expect(birthPlace.getAttribute("aria-describedby")).toBe(locationError.id);
    expect(locationError.getAttribute("role")).toBe("alert");
  });

  it("announces transaction consent errors assertively", () => {
    render(
      <>
        <AddVersionConsentSection
          t={t as any}
          consents={{
            hash: false,
            legal: false,
            passphrase: false,
          }}
          consentError="Add version consent required"
          onToggleConsent={vi.fn()}
        />
        <MintConsentSection
          t={t as any}
          consents={{ public: false, age: false, legal: false }}
          consentError="Mint consent required"
          onToggleConsent={vi.fn()}
        />
      </>,
    );

    const alerts = screen.getAllByRole("alert");
    expect(alerts.map((alert) => alert.textContent)).toEqual([
      "Add version consent required",
      "Mint consent required",
    ]);
    expect(alerts.every((alert) => alert.getAttribute("aria-live") === "assertive")).toBe(true);
  });

});
