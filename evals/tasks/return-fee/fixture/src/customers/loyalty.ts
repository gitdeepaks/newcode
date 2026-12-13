import type { Order } from "../orders/orders";

const CENTS_PER_POINT = 100;

export function loyaltyPoints(orders: readonly Order[]): number {
  return orders
    .filter(({ status }) => status === "shipped")
    .reduce((sum, { cents }) => sum + Math.floor(cents / CENTS_PER_POINT), 0);
}
