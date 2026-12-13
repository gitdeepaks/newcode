import type { Order } from "../orders/orders";

export function exportOrders(orders: readonly Order[]): string {
  return [
    "id,customer,cents,status",
    ...orders.map(({ id, customerId, cents, status }) =>
      [id, customerId, cents, status].join(","),
    ),
  ].join("\n");
}
