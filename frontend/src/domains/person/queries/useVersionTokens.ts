import { useEffect, useMemo, useState } from "react";
import type { VersionTokenPage } from "../../../shared/clients/personReadGateway";
import { usePersonGateway } from "./usePersonGateway";

const PAGE_SIZE = 20;

export function useVersionTokens(
  personHash: string | null,
  versionIndex: number,
  revision: string | number = 0,
) {
  const gateway = usePersonGateway();
  const target = useMemo(
    () => ({ gateway, personHash, versionIndex }),
    [gateway, personHash, versionIndex],
  );
  const session = useMemo(() => ({ target, revision, cursor: {} }), [target, revision]);
  const [position, setPosition] = useState({ target, offset: 0 });
  const [retry, setRetry] = useState(0);
  const offset = position.target === target ? position.offset : 0;
  const request = useMemo(() => ({ ...session, offset, retry }), [session, offset, retry]);
  const [result, setResult] = useState<{
    request: typeof request;
    page: VersionTokenPage | null;
  }>();
  const enabled = Boolean(gateway && personHash && versionIndex > 0);

  useEffect(() => {
    const { gateway, personHash, versionIndex } = request.target;
    if (!gateway || !personHash || versionIndex < 1) return;
    let active = true;
    void Promise.resolve()
      .then(() =>
        gateway.listVersionTokens(
          personHash,
          versionIndex,
          request.offset,
          PAGE_SIZE,
          request.cursor,
        ),
      )
      .then(
        (page) => {
          if (active) setResult({ request, page });
        },
        () => {
          if (active) setResult({ request, page: null });
        },
      );
    return () => {
      active = false;
    };
  }, [request]);

  const settled = result?.request === request ? result : null;
  const page = settled?.page ?? null;
  return {
    offset,
    page,
    loading: enabled && !settled,
    error: Boolean(settled && !page),
    reload: () => setRetry((value) => value + 1),
    previous: () => setPosition({ target, offset: Math.max(0, offset - PAGE_SIZE) }),
    next: () => {
      if (page?.hasMore) setPosition({ target, offset: page.nextOffset });
    },
  };
}
