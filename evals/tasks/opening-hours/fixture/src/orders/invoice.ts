import { formatMoney } from "../pricing/currency";
import type { Order } from "./orders";

export function invoiceLines(order: Order): string[] {
  return [
    ...order.lines.map(
      ({ product, count }) =>
        `${count} x ${product.name}: ${formatMoney(product.cents * count, "EUR")}`,
    ),
    `Total: ${formatMoney(order.cents, "EUR")}`,
  ];
}
