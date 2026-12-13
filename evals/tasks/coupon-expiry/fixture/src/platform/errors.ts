export type ErrorCode = "not_allowed" | "not_found" | "invalid";

/** An error the shop can show: its code picks the text and the HTTP status. */
export class ShopError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ShopError";
  }
}
