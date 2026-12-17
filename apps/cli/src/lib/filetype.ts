/** The tree-sitter grammar for a file, of those OpenTUI ships with. */
export function filetypeOf(file: string): { filetype?: string } {
  const extension = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
  switch (extension) {
    case "ts":
    case "tsx":
    case "mts":
    case "cts":
      return { filetype: "typescript" };
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return { filetype: "javascript" };
    case "md":
      return { filetype: "markdown" };
    default:
      return {};
  }
}
