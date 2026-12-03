import { useTranslation } from "react-i18next";

export function VersionTokenPagination({
  hasPrevious,
  hasNext,
  previous,
  next,
}: {
  hasPrevious: boolean;
  hasNext: boolean;
  previous: () => void;
  next: () => void;
}) {
  const { t } = useTranslation();
  if (!hasPrevious && !hasNext) return null;
  return (
    <div className="flex justify-between gap-3 text-sm">
      <button
        type="button"
        className="text-primary disabled:opacity-50"
        onClick={previous}
        disabled={!hasPrevious}
      >
        {t("search.prev", "Previous")}
      </button>
      <button
        type="button"
        className="text-primary disabled:opacity-50"
        onClick={next}
        disabled={!hasNext}
      >
        {t("search.next", "Next")}
      </button>
    </div>
  );
}
