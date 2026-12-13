// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PersonModalIcon, TokenArtwork, TokenThumbnail } from "./TokenArtwork";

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
  vi.unstubAllGlobals();
  mocks.tokenURI.mockReset();
  mocks.artworkRenderer.mockReset();
  mocks.config.chainId = 1;
});

describe("TokenArtwork", () => {
  it("keeps the person icon until a modal has a usable portrait and restores it on error", async () => {
    const { container, rerender } = render(<PersonModalIcon />);
    const icon = container.querySelector("svg")!;
    expect(icon.parentElement?.childElementCount).toBe(1);
    rerender(<PersonModalIcon tokenId="0" />);
    expect(mocks.artworkRenderer).not.toHaveBeenCalled();

    mocks.tokenURI.mockResolvedValueOnce(uri);
    rerender(<PersonModalIcon tokenId="46" />);
    expect(icon.parentElement?.childElementCount).toBe(1);
    const portrait = await screen.findByRole("img", { name: "NFT image #46" });
    expect(portrait.getAttribute("src")).toBe(image);
    expect(icon.nextElementSibling).toBe(portrait);
    fireEvent.error(portrait);
    expect(screen.queryByRole("img")).toBeNull();
    expect(icon.parentElement?.childElementCount).toBe(1);
  });

  it("starts reads only for visible thumbnails and shares requests with other views", async () => {
    let notify!: IntersectionObserverCallback;
    const observed: Element[] = [];
    const unobserve = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          notify = callback;
        }
        observe(node: Element) {
          observed.push(node);
        }
        unobserve = unobserve;
        disconnect() {}
      },
    );
    mocks.tokenURI.mockResolvedValue(uri);
    const view = render(
      <>
        <TokenThumbnail tokenId="101" className="size-10" />
        <TokenThumbnail tokenId="102" className="size-10" />
        <TokenThumbnail tokenId="101" className="size-10" />
        <TokenThumbnail tokenId="103" className="size-10" />
      </>,
    );
    expect(mocks.artworkRenderer).not.toHaveBeenCalled();
    expect(mocks.tokenURI).not.toHaveBeenCalled();
    await act(async () => {
      notify(
        observed.map(
          (target, i) =>
            ({
              target,
              isIntersecting: i < 3,
            }) as IntersectionObserverEntry,
        ),
        {} as IntersectionObserver,
      );
    });
    expect(mocks.artworkRenderer).toHaveBeenCalledTimes(1);
    expect(mocks.tokenURI.mock.calls).toEqual([["101"], ["102"]]);
    expect(screen.getAllByRole("img", { name: "NFT image #101" })).toHaveLength(2);
    fireEvent.error(screen.getByRole("img", { name: "NFT image #102" }));
    expect(screen.queryByRole("img", { name: "NFT image #102" })).toBeNull();
    view.unmount();
    expect(unobserve).toHaveBeenCalledTimes(4);
    render(<TokenArtwork tokenId="101" />);
    expect((await screen.findByRole("img")).getAttribute("src")).toBe(image);
    expect(mocks.tokenURI).toHaveBeenCalledTimes(2);
  });

  it("bounds thumbnail reads, drops queued work after unmount and lets detail reads through", async () => {
    const finish: Array<() => void> = [];
    mocks.tokenURI.mockImplementation((id: string) =>
      id === "210"
        ? Promise.resolve(uri)
        : new Promise<string>((resolve) => finish.push(() => resolve(uri))),
    );
    const list = render(
      <>
        {[201, 202, 203, 204, 205, 206].map((id) => (
          <TokenThumbnail key={id} tokenId={id} className="size-10" />
        ))}
      </>,
    );
    await waitFor(() => expect(mocks.tokenURI).toHaveBeenCalledTimes(4));
    render(<TokenArtwork tokenId="210" />);
    await screen.findByRole("img", { name: "NFT image" });
    await act(async () => finish.shift()!());
    expect(mocks.tokenURI).toHaveBeenCalledWith(205);
    list.unmount();
    await act(async () => finish.forEach((done) => done()));
    expect(mocks.tokenURI).not.toHaveBeenCalledWith(206);
  });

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
