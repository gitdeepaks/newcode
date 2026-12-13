import { ShopError } from "../platform/errors";
import type { Order } from "./orders";

const FREE_DAYS = 14;

export type ReturnRequest = { order: Order; daysSinceDelivery: number };

export function isFreeReturn({ daysSinceDelivery }: ReturnRequest): boolean {
  return daysSinceDelivery <= FREE_DAYS;
}

const LAST_DAY = 30;
const FEE_CENTS = 490;

export function returnFee(request: ReturnRequest): number {
  if (request.daysSinceDelivery > LAST_DAY) {
    throw new ShopError("not_allowed", "It is too late to return this order");
  }
  return isFreeReturn(request) ? 0 : FEE_CENTS;
}
