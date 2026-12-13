import type { Order } from "./orders";

const FREE_DAYS = 14;

export type ReturnRequest = { order: Order; daysSinceDelivery: number };

export function isFreeReturn({ daysSinceDelivery }: ReturnRequest): boolean {
  return daysSinceDelivery <= FREE_DAYS;
}
