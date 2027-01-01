export type Colour = readonly [red: number, green: number, blue: number];

/**
 * The colour behind each cell of a screen that tmux printed with its escapes,
 * or null where the terminal's own shows. Read by row, then by column.
 */
export function backgroundsOf(screen: string): (Colour | null)[][] {
  let colour: Colour | null = null;
  return screen.split("\n").map((line) => {
    const cells: (Colour | null)[] = [];
    // biome-ignore lint/suspicious/noControlCharactersInRegex: an escape begins with one.
    for (const [part, codes] of line.matchAll(/\x1b\[([\d;]*)m|[^\x1b]/gu)) {
      if (codes === undefined) {
        cells.push(...Array(Bun.stringWidth(part)).fill(colour));
      } else {
        colour = applied(colour, codes.split(";").map(Number));
      }
    }
    return cells;
  });
}

function applied(before: Colour | null, codes: number[]): Colour | null {
  let colour = before;
  for (let i = 0; i < codes.length; i += 1) {
    const code = codes[i] ?? 0;
    if (code === 0 || code === 49) {
      colour = null;
    } else if (code === 38 || code === 48) {
      const isIndex = codes[i + 1] === 5;
      const [red = 0, green = 0, blue = 0] = codes.slice(i + 2, i + 5);
      if (code === 48) {
        colour = isIndex ? indexed(red) : [red, green, blue];
      }
      i += isIndex ? 2 : 4;
    }
  }
  return colour;
}

/** One of the 256 colours. The first 16 are the user's own, so no one knows. */
function indexed(index: number): Colour | null {
  if (index >= 232) {
    const grey = 8 + (index - 232) * 10;
    return [grey, grey, grey];
  }
  if (index < 16) {
    return null;
  }
  const at = index - 16;
  return [step(Math.floor(at / 36)), step(Math.floor(at / 6)), step(at)];
}

function step(level: number): number {
  const sixth = level % 6;
  return sixth === 0 ? 0 : 55 + sixth * 40;
}

/** From 0, black, to 255, white. */
export function brightness([red, green, blue]: Colour): number {
  return (red + green + blue) / 3;
}
