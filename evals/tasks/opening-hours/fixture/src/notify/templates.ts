import type { Order } from "../orders/orders";

const SUBJECTS: Record<Order["status"], string> = {
  pending: "We are waiting for your payment",
  paid: "Thanks for your payment",
  shipped: "Your order is on its way",
};

export function orderSubject(order: Order): string {
  return SUBJECTS[order.status];
}
