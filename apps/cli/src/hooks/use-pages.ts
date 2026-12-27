import { useState } from "react";

/** Pages of something the user has to see in full before they can allow it. */
export function usePages<Line>(lines: readonly Line[], linesPerPage: number) {
  const [page, setPage] = useState(0);
  const [lastPageSeen, setLastPageSeen] = useState(0);
  const pages = Math.max(1, Math.ceil(lines.length / linesPerPage));
  const shownPage = Math.min(page, pages - 1);
  const isAllSeen = lastPageSeen >= pages - 1;

  function turnTo(next: number) {
    const within = Math.max(0, Math.min(pages - 1, next));
    setPage(within);
    setLastPageSeen((last) => Math.max(last, within));
  }

  return {
    pages,
    isAllSeen,
    shown: lines.slice(
      shownPage * linesPerPage,
      (shownPage + 1) * linesPerPage,
    ),
    /** Null when there is only one page. */
    label:
      pages === 1
        ? null
        : `Page ${shownPage + 1} of ${pages}${isAllSeen ? " · ←→ turn" : " · → shows the rest, then you can allow it"}`,
    back: () => turnTo(shownPage - 1),
    forward: () => turnTo(shownPage + 1),
  };
}
