// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NodeDetailTrustedEndorsersSection } from "./NodeDetailModalSections";

afterEach(cleanup);

const t: any = (_k: string, d?: any) => (typeof d === "string" ? d : _k);
const ME = "0x8c1e77b409ad3f2650c8b1e0d7a4f39c2b6e0417";
const SOMEONE_ELSE = "0x2f77c3d19ae5307f24b1cc98da6053e17f2b40a9";
const HASH = `0x${"1".repeat(64)}`;

function makeAccess() {
  return {
    connectedAddress: ME,
    loadTrustedEndorsers: vi.fn(async () => []),
    addTrustedEndorser: vi.fn(async () => {}),
    removeTrustedEndorser: vi.fn(async () => {}),
  };
}

function renderSection(nodeData: any, managerResolving = true) {
  const access = makeAccess();
  render(
    <NodeDetailTrustedEndorsersSection
      t={t}
      nodeData={nodeData}
      access={access as any}
      onCopy={() => {}}
      managerResolving={managerResolving}
    />,
  );
  return access;
}

const shallow = { personHash: HASH, versionIndex: 1 };

describe("NodeDetailTrustedEndorsersSection edit affordance", () => {
  it("reports that it is still checking while the manager address is unresolved", async () => {
    // A first open starts from the shallow graph node: `addedBy` has not been
    // merged yet, so permission is unknown rather than denied.
    const access = renderSection(shallow);
    await waitFor(() => expect(access.loadTrustedEndorsers).toHaveBeenCalled());
    expect(screen.getByText("Checking edit permission…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  });

  it("offers the editor once the submitter arrives with the version details", async () => {
    const access = renderSection({ ...shallow, addedBy: ME }, false);
    await waitFor(() => expect(access.loadTrustedEndorsers).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Add" })).toBeTruthy();
    expect(screen.queryByText("Checking edit permission…")).toBeNull();
  });

  it("falls back to read-only once the lookup settles with no manager", async () => {
    // A missing NFT contract or a failed version-details read must not leave the
    // permission check spinning forever.
    const access = renderSection({ ...shallow, tokenId: "482" }, false);
    await waitFor(() => expect(access.loadTrustedEndorsers).toHaveBeenCalled());
    expect(screen.queryByText("Checking edit permission…")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  });

  it("stays read-only for a version someone else manages", async () => {
    const access = renderSection({ ...shallow, addedBy: SOMEONE_ELSE, tokenId: "482", owner: ME }, false);
    await waitFor(() => expect(access.loadTrustedEndorsers).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    expect(screen.queryByText("Checking edit permission…")).toBeNull();
  });

  it("allows the contributor to edit sources while another account holds the latest NFT", async () => {
    const access = renderSection({ ...shallow, addedBy: ME, tokenId: "482", owner: SOMEONE_ELSE });
    await waitFor(() => expect(access.loadTrustedEndorsers).toHaveBeenCalled());
    expect(screen.queryByText("Checking edit permission…")).toBeNull();
    expect(screen.getByRole("button", { name: "Add" })).toBeTruthy();
  });
});
