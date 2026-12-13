// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TokenArtwork } from "./TokenArtwork";

const mocks = vi.hoisted(() => ({
  tokenURI: vi.fn(),
  artworkRenderer: vi.fn(async () => "0x01"),
  config: { chainId: 1, rpcUrl: "https://test.invalid", contractAddress: "0x1234" },
}));
vi.mock("../../config", () => ({ useConfig: () => mocks.config }));
vi.mock("../../../shared/clients/contractFactory", () => ({
  createDeepFamilyContract: () => ({
    tokenURI: mocks.tokenURI,
    artworkRenderer: mocks.artworkRenderer,
  }),
}));
vi.mock("../../../shared/clients/providerRegistry", () => ({ getReadonlyProvider: () => ({}) }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (_: string, fallback: string) => fallback }),
}));

const image = "data:image/svg+xml;base64," + btoa("<svg/>");
const uri = "data:application/json;base64," + btoa(JSON.stringify({ image }));

afterEach(() => {
  cleanup();
  mocks.tokenURI.mockReset();
  mocks.artworkRenderer.mockReset();
  mocks.config.chainId = 1;
});

describe("TokenArtwork", () => {
  it("reuses the cached image only while the same renderer is active", async () => {
    const nextImage = "data:image/svg+xml;base64," + btoa("<svg><circle/></svg>");
    mocks.tokenURI
      .mockResolvedValueOnce(uri)
      .mockResolvedValueOnce(
        "data:application/json;base64," + btoa(JSON.stringify({ image: nextImage })),
      );
    for (let i = 0; i < 2; i++) {
      const view = render(<TokenArtwork tokenId="76" />);
      expect((await screen.findByRole("img")).getAttribute("src")).toBe(image);
      view.unmount();
    }
    expect(mocks.tokenURI).toHaveBeenCalledTimes(1);
    mocks.artworkRenderer.mockResolvedValueOnce("0x02");
    render(<TokenArtwork tokenId="76" />);
    expect((await screen.findByRole("img")).getAttribute("src")).toBe(nextImage);
    expect(mocks.tokenURI).toHaveBeenCalledTimes(2);
  });

  it("keeps the detail view usable if artwork is unavailable", async () => {
    mocks.tokenURI.mockRejectedValueOnce(new Error("RPC unavailable"));
    render(
      <article>
        DeepFamily #73
        <TokenArtwork tokenId="73" />
      </article>,
    );
    await waitFor(() => expect(mocks.tokenURI).toHaveBeenCalledWith("73"));
    expect(screen.getByText("DeepFamily #73")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("clears the old image and ignores responses from another network", async () => {
    let finish!: (value: string) => void;
    mocks.tokenURI
      .mockResolvedValueOnce(uri)
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce("");
    const { rerender } = render(<TokenArtwork tokenId="41" />);
    expect((await screen.findByRole("img")).getAttribute("src")).toBe(image);
    rerender(<TokenArtwork tokenId="42" />);
    expect(screen.queryByRole("img")).toBeNull();
    await waitFor(() => expect(mocks.tokenURI).toHaveBeenCalledTimes(2));
    mocks.config.chainId = 2;
    rerender(<TokenArtwork tokenId="42" />);
    await waitFor(() => expect(mocks.tokenURI).toHaveBeenCalledTimes(3));
    await act(async () => finish(uri));
    expect(screen.queryByRole("img")).toBeNull();
  });
});
