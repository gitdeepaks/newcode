import type { Order } from "../orders/orders";
import { formatMoney } from "../pricing/currency";

export type Dashboard = {
  orders: Record<Order["status"], number>;
  revenue: string;
};

export function buildDashboard(orders: readonly Order[]): Dashboard {
  const counts = { pending: 0, paid: 0, shipped: 0 };
  let cents = 0;
  for (const order of orders) {
    counts[order.status] += 1;
    cents += order.status === "pending" ? 0 : order.cents;
  }
  return { orders: counts, revenue: formatMoney(cents, "EUR") };
}
