# cart

Order maths for the shop.

## API

- `calcTotal(items)` returns the order total in cents.
- `checkoutSummary(items, shippingCents)` adds shipping to the result of `calcTotal`.
- `formatReceipt(items)` renders a plain-text receipt.
