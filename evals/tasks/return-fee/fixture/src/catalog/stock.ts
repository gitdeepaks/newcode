import { fail, ok, type Result } from "../platform/result";

export type Stock = ReadonlyMap<string, number>;

export function takeFromStock(
  stock: Stock,
  sku: string,
  count: number,
): Result<Stock> {
  const left = (stock.get(sku) ?? 0) - count;
  return left < 0
    ? fail(`Only ${stock.get(sku) ?? 0} left of ${sku}`)
    : ok(new Map([...stock, [sku, left]]));
}
