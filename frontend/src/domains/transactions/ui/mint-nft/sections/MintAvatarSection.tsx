import { useEffect, useRef, useState } from "react";
import { encodeBase64, hexlify } from "ethers";
import { ModalSectionHeading, MODAL_FIELD } from "../../../../../shared/ui";
import { decodePortrait, encodePortrait, type PortraitCrop } from "../model/mintAvatar";
import { ConsentCheckbox } from "../../shared/ConsentCheckbox";
import type { MintSupplementFormProps } from "./MintSupplementForm";

const centered = { x: 0.5, y: 0.5, zoom: 1 };

export function MintAvatarSection({
  t,
  register,
  errors,
  watch,
  setValue,
}: MintSupplementFormProps) {
  const [source, setSource] = useState<ImageBitmap | null>(null);
  const [failed, setFailed] = useState(false);
  const [crop, setCrop] = useState(centered);
  const revision = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const avatar = watch("avatar");
  const accepted = watch("avatarAccepted");
  const custom = avatar && avatar !== "0x";

  useEffect(
    () => () => {
      revision.current++;
    },
    [],
  );
  useEffect(
    () => () => {
      source?.close();
    },
    [source],
  );
  function pending() {
    setFailed(false);
    setValue("avatarAccepted", false);
    setValue("avatar", "");
  }
  async function choose(file?: File) {
    const current = ++revision.current;
    setCrop(centered);
    setSource(null);
    pending();
    if (!file) {
      if (fileInput.current) fileInput.current.value = "";
      setValue("avatar", "0x");
      return;
    }
    try {
      const bitmap = await decodePortrait(file);
      if (current === revision.current) setSource(bitmap);
      else bitmap.close();
    } catch {
      if (current === revision.current) setFailed(true);
    }
  }

  useEffect(() => {
    if (!source) return;
    let cancelled = false;
    const request = revision.current;
    const timer = window.setTimeout(async () => {
      try {
        const jpeg = await encodePortrait(source, crop);
        if (!cancelled && request === revision.current) setValue("avatar", hexlify(jpeg));
      } catch {
        if (!cancelled && request === revision.current) setFailed(true);
      }
    }, 100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [source, crop, setValue]);

  const slider = (key: keyof PortraitCrop, label: string) => (
    <label className="grid grid-cols-[auto_1fr] items-center gap-2 text-xs text-ink-muted">
      {label}
      <input
        type="range"
        min={key === "zoom" ? 1 : 0}
        max={key === "zoom" ? 3 : 1}
        step={0.01}
        className="w-full min-w-0 accent-primary"
        value={crop[key]}
        onChange={(event) => {
          revision.current++;
          pending();
          setCrop({ ...crop, [key]: Number(event.target.value) });
        }}
      />
    </label>
  );

  return (
    <section className="space-y-3">
      <ModalSectionHeading>
        {t("mintNFT.presentation", "Public name and portrait")}
      </ModalSectionHeading>
      <label className="block space-y-1 text-sm font-medium">
        <span>{t("mintNFT.nickname", "Nickname (optional)")}</span>
        <input
          {...register("nickname")}
          autoComplete="off"
          aria-invalid={!!errors.nickname}
          aria-describedby={errors.nickname ? "mint-nickname-error" : "mint-nickname-hint"}
          className={MODAL_FIELD}
        />
      </label>
      {errors.nickname && (
        <p id="mint-nickname-error" role="alert" className="text-xs text-danger">
          {errors.nickname.message}
        </p>
      )}
      <p id="mint-nickname-hint" className="text-xs text-ink-muted">
        {t(
          "mintNFT.nicknameHint",
          "A nickname is public and self-chosen. Leave blank to use the disclosed name or NFT number. Neither the nickname nor portrait can be changed later.",
        )}
      </p>
      <label className="block space-y-1 text-sm font-medium">
        <span>{t("mintNFT.avatar", "Portrait (optional)")}</span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          ref={fileInput}
          className="block w-full text-xs file:rounded-lg file:bg-surface-alt file:py-2 file:px-3 file:text-ink file:mr-2"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void choose(file);
          }}
        />
      </label>
      <p className="text-xs text-ink-muted">
        {t(
          "mintNFT.avatarHint",
          "JPEG, PNG or WebP up to 12 MiB. Cropped locally to a 256 × 256 JPEG, up to 16 KiB. A portrait increases gas cost and may identify the person.",
        )}
      </p>
      {avatar !== "0x" && (
        <button
          type="button"
          className="text-sm font-medium underline text-primary"
          onClick={() => void choose()}
        >
          {t("mintNFT.removeAvatar", "Remove portrait and use generated artwork")}
        </button>
      )}
      {source && (
        <div className="grid grid-cols-[6rem_1fr] gap-3 items-center">
          {custom ? (
            <img
              className="w-24 h-24 rounded-xl"
              alt={t("mintNFT.crop", "Cropped portrait")}
              src={"data:image/jpeg;base64," + encodeBase64(avatar)}
            />
          ) : (
            <div className="w-24 h-24 bg-surface-alt rounded-xl" />
          )}
          <div className="space-y-2">
            {slider("zoom", t("mintNFT.zoom", "Zoom"))}
            {slider("x", t("mintNFT.cropX", "Horizontal"))}
            {slider("y", t("mintNFT.cropY", "Vertical"))}
            {custom && (
              <p className="text-xs text-ink-muted">
                JPEG · {((avatar.length - 2) / 2048).toFixed(1)} KiB
              </p>
            )}
          </div>
        </div>
      )}
      {failed && (
        <p role="alert" className="text-xs text-danger">
          {t(
            "mintNFT.avatarError",
            "Could not prepare the portrait. Try a smaller JPEG, PNG or WebP, or remove it.",
          )}
        </p>
      )}
      {custom && (
        <ConsentCheckbox checked={accepted} onChange={() => setValue("avatarAccepted", !accepted)}>
          {t(
            "mintNFT.avatarConsent",
            "I am authorized to publish this portrait permanently on-chain.",
          )}
        </ConsentCheckbox>
      )}
    </section>
  );
}
