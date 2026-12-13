import type { Order } from "./orders";

export function ordersOf(
  orders: readonly Order[],
  customerId: string,
): Order[] {
  return orders.filter((order) => order.customerId === customerId);
}
