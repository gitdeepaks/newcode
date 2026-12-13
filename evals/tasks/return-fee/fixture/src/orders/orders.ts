import type { CartLine } from "../cart/cart";
import { ShopError } from "../platform/errors";
import { newId } from "../platform/ids";

export type Order = {
  id: string;
  customerId: string;
  lines: readonly CartLine[];
  cents: number;
  status: "pending" | "paid" | "shipped";
};

export function placeOrder(
  customerId: string,
  lines: readonly CartLine[],
  cents: number,
): Order {
  return { id: newId("order"), customerId, lines, cents, status: "pending" };
}

export function pay(order: Order): Order {
  if (order.status !== "pending") {
    throw new ShopError(
      "not_allowed",
      `Order ${order.id} is already ${order.status}`,
    );
  }
  return { ...order, status: "paid" };
}

export function ship(order: Order): Order {
  if (order.status !== "paid") {
    throw new ShopError("not_allowed", `Order ${order.id} isn't paid`);
  }
  return { ...order, status: "shipped" };
}
