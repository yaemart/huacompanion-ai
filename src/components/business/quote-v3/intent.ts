import type { StaffQuoteProof } from "./recovery.ts";

export function staffIntentVerifier(
  actorID: number,
  caseID: number,
  request: typeof fetch,
  onScopeDenied?: (status: number) => void,
) {
  return async (body: string, team: number, signal: AbortSignal): Promise<StaffQuoteProof> => {
    const path = "/api/business/quotes-v3/inspect";
    const init = { signal, cache: "no-store", redirect: "error" } as const;
    const r = await request(
      "/api/business?resource=quote-scope&expectedActorID=" + actorID + "&id=" + caseID,
      init,
    );
    if (r.status !== 200) {
      if (!signal.aborted && [401, 403, 404].includes(r.status)) onScopeDenied?.(r.status);
      throw Error("Scope unavailable");
    }
    const scope = await r.json();
    const b = JSON.parse(body);
    if (
      signal.aborted ||
      scope.actorID !== actorID ||
      b.expectedActorID !== actorID ||
      scope.caseID !== caseID ||
      b.caseID !== caseID ||
      !Number.isSafeInteger(scope.teamID) ||
      scope.teamID < 1 ||
      team !== scope.teamID ||
      (b.action === "review" &&
        (scope.manager !== true || (b.selfReview && scope.admin !== true))) ||
      (b.action === "quote" &&
        scope.manager !== true &&
        b.quote.lines.some((l: object) => Object.hasOwn(l, "costVersionID")))
    )
      throw Error("Scope unavailable");
    const checked = await request(path, {
      ...init,
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Quote-Team": String(scope.teamID) },
      body,
    });
    if (checked.status !== 200) throw Error("Invalid original intent");
    const proof = await checked.json();
    if (proof.actorID !== actorID || proof.caseID !== caseID || proof.teamID !== scope.teamID)
      throw Error("Scope changed");
    return proof;
  };
}
