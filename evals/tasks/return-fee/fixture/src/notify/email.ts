import type { Customer } from "../customers/customer";
import { greeting } from "../customers/customer";
import type { Order } from "../orders/orders";
import { orderSubject } from "./templates";

export type Email = { to: string; subject: string; body: string };

export function orderEmail(customer: Customer, order: Order): Email {
  return {
    to: customer.email,
    subject: orderSubject(order),
    body: `${greeting(customer)},\n\nThis is about order ${order.id}.`,
  };
}
