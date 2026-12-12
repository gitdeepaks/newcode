import { expect, test } from "bun:test";
import { cartLabel } from "../src/features/cart/cart-label";
import { giftCardLabel } from "../src/features/gift-card/gift-card-label";
import { legacyReceipt } from "../src/legacy/receipt";

test("labels read as before", () => {
  expect(cartLabel(1_999)).toBe("Cart: $19.99");
  expect(giftCardLabel([{ cents: 500, currency: "GBP" }])).toBe(
    "Gift card\n- £5.00",
  );
  expect(legacyReceipt(5)).toBe("RECEIPT USD 5.00");
});
