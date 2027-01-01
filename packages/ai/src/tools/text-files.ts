import { isUtf8 } from "node:buffer";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { hasSecretMark } from "../sandbox/secret-files";

export type FileText = {
  /** Characters that aren't UTF-8 are lost: only "utf-8" can be written back. */
  text: string;
  encoding: "utf-8" | "utf-16" | "binary" | "unknown";
};

/** As far as git looks for the zero byte that text doesn't have. */
const BINARY_LOOKS_AT = 8_000;

/**
 * A file's content as text, whatever it is. Throws if it isn't a file:
 * reading a pipe would wait forever. `shown` is how the model named it.
 *
 * Also throws for a secret that the sandbox marked, unless `mayShow` has it:
 * it can have taken the file's place after the user was asked about that.
 */
export async function readText(
  file: string,
  shown: string,
  mayShow: readonly string[] = [],
): Promise<FileText> {
  // Without waiting for someone to write to a pipe.
  const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (info.isDirectory()) {
      throw new Error(`${shown} is a directory`);
    }
    if (!info.isFile()) {
      throw new Error(
        `${shown} isn't a regular file, but something like a pipe or a device.`,
      );
    }
    if (hasSecretMark(info) && !mayShow.includes(file)) {
      throw new Error(
        `${shown} may hold secrets, and the user wasn't asked about that: it may have changed just now. Call the tool again, so that they are.`,
      );
    }
    return decode(await handle.readFile());
  } finally {
    await handle.close();
  }
}

/** The text of a file that is to be changed: every byte must come back. */
export async function readTextToChange(
  file: string,
  shown: string,
  mayShow?: readonly string[],
): Promise<string> {
  const { text, encoding } = await readText(file, shown, mayShow);
  switch (encoding) {
    case "utf-8":
      return text;
    case "binary":
      throw new Error(
        `${shown} is a binary file, which a file tool would destroy. Nothing was changed.`,
      );
    case "utf-16":
    case "unknown":
      throw new Error(
        `${shown} isn't UTF-8, so a file tool would destroy some of its characters. Change it with bash, in its own encoding, for example with perl or iconv. Nothing was changed.`,
      );
  }
}

/** Null if there is no file. */
export async function readTextToChangeOrNull(
  file: string,
  shown: string,
  mayShow?: readonly string[],
): Promise<string | null> {
  try {
    return await readTextToChange(file, shown, mayShow);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

function decode(bytes: Buffer): FileText {
  const text = bytes.toString("utf8");
  const isUtf16 =
    (bytes[0] === 0xff && bytes[1] === 0xfe) ||
    (bytes[0] === 0xfe && bytes[1] === 0xff);
  if (isUtf16) {
    return { text, encoding: "utf-16" };
  }
  if (bytes.subarray(0, BINARY_LOOKS_AT).includes(0)) {
    return { text, encoding: "binary" };
  }
  return { text, encoding: isUtf8(bytes) ? "utf-8" : "unknown" };
}
