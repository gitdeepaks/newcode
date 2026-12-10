# cart

Order maths for the shop.

## API

- `computeOrderTotal(items)` returns the order total in cents.
- `checkoutSummary(items, shippingCents)` adds shipping to the result of `computeOrderTotal`.
- `formatReceipt(items)` renders a plain-text receipt.
