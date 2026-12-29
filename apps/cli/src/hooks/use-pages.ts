import { useTerminalDimensions } from "@opentui/react";
import { useState } from "react";

/**
 * Pages of something the user has to see in full before they can allow it. A
 * terminal of another size has other pages, so there it starts over: a page
 * number would stand for lines that weren't shown.
 */
export function usePages<Line>(lines: readonly Line[], linesPerPage: number) {
  const { width, height } = useTerminalDimensions();
  const size = `${width}x${height}`;
  const [turned, setTurned] = useState({ size, page: 0, lastPageSeen: 0 });
  const { page, lastPageSeen } =
    turned.size === size ? turned : { page: 0, lastPageSeen: 0 };
  const pages = Math.max(1, Math.ceil(lines.length / linesPerPage));
  const shownPage = Math.min(page, pages - 1);
  const isAllSeen = lastPageSeen >= pages - 1;

  function turnTo(next: number) {
    const within = Math.max(0, Math.min(pages - 1, next));
    setTurned({
      size,
      page: within,
      lastPageSeen: Math.max(lastPageSeen, within),
    });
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
