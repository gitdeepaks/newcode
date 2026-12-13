import type { CodingModelId } from "newcode-ai";
import { useEffect, useState } from "react";
import { balanceNotice } from "../lib/balance-notice";
import { client } from "../lib/client";

/** While a warning shows, how often to look whether the user topped up. */
const RECHECK_MS = 30_000;

/**
 * The low-balance warning to show before the next turn, or null. `ready` is
 * whether the user could send one now: the balance is read each time that
 * becomes true, so after every turn.
 */
export function useBalanceNotice({
  modelId,
  contextTokens,
  ready,
}: {
  modelId: CodingModelId;
  contextTokens: number;
  ready: boolean;
}): string | null {
  const [spendableCredits, setSpendableCredits] = useState<number | null>(null);
  const notice =
    spendableCredits === null
      ? null
      : balanceNotice({ modelId, contextTokens, spendableCredits });
  const isLow = notice !== null;

  useEffect(() => {
    if (!ready) {
      return;
    }
    let cancelled = false;

    async function loadBalance() {
      try {
        const res = await client.payments.balance.$get();
        if (!res.ok) {
          return;
        }
        const balance = await res.json();
        if (!cancelled) {
          setSpendableCredits(balance.spendableCredits);
        }
      } catch {
        // Only a warning: the server checks the balance for every turn.
      }
    }

    void loadBalance();
    const recheck = isLow
      ? setInterval(() => void loadBalance(), RECHECK_MS)
      : undefined;
    return () => {
      cancelled = true;
      clearInterval(recheck);
    };
  }, [ready, isLow]);

  return notice;
}
