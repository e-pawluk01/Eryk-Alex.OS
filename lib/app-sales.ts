// For now Analytics reads two sources (Eryk, 21 Dec): the sheet (old stock) and the stock app's sales (new stock,
// all bought). They never overlap: old stock is only in the sheet, new stock only in the app. Once everything is in
// the app, the sheet side goes and this becomes the only source. Runs in the browser with the signed-in user; the month-end cron passes its admin client.
import { differenceInCalendarDays, format, parseISO, startOfMonth, endOfMonth } from "date-fns";
import { supabase } from "./supabase";

/** Adds the app's sales for `month` (sold up to `soldBy`, yyyy-MM-dd, if given) into a getMonthlyAnalytics result. */
export async function withAppSales<T extends { data?: any; error?: string }>(res: T, month: Date, soldBy?: string, db: any = supabase): Promise<T> {
  if (res.error || !res.data) return res;
  const from = format(startOfMonth(month), "yyyy-MM-dd"), to = soldBy ?? format(endOfMonth(month), "yyyy-MM-dd");
  const { data: rows, error } = await db.from("stock_sales")
    .select("sold_price, fees, shipping, sold_on, stock_items(code, sku, item_cost, paid, non_gbp_fee, purchase_fee, date_added, notes), stock_platforms(name)")
    .is("returned_on", null).gte("sold_on", from).lte("sold_on", to);
  if (error || !rows?.length) return res; // the sheet's numbers still show if the app can't be read
  const d = { ...res.data, salesTable: [...(res.data.salesTable ?? [])], items: [...(res.data.items ?? [])] };
  for (const r of rows as any[]) {
    const it = r.stock_items ?? {}, sold = Number(r.sold_price) || 0, fees = Number(r.fees) || 0, ship = Number(r.shipping) || 0;
    const buy = it.item_cost != null ? Number(it.item_cost) : (Number(it.paid) || 0) + (Number(it.non_gbp_fee) || 0) + (Number(it.purchase_fee) || 0);
    const days = it.date_added ? differenceInCalendarDays(parseISO(r.sold_on), parseISO(it.date_added)) : null;
    d.revenue += sold; d.cogs += buy; d.sellingCosts += fees + ship; d.sellingFees += fees; d.shippingCosts += ship; d.itemsSold++;
    d.salesTable.push({ sku: it.sku || it.code || "N/A", buy, sold, fees, ship, profit: sold - buy - fees - ship, tts: days ?? "N/A", soldOn: r.sold_on, note: it.notes ?? "", platform: r.stock_platforms?.name ?? "" });
    d.items.push({ sku: it.sku || it.code || "", buy, esp: null, status: "sold", exitOn: r.sold_on, sourcedOn: it.date_added ?? null, days, sourcedFrom: "" });
  }
  d.grossProfit = d.revenue - d.cogs - d.sellingCosts - d.writtenOff;
  d.grossMargin = d.revenue > 0 ? (d.grossProfit / d.revenue) * 100 : 0;
  d.avgSalePrice = d.itemsSold > 0 ? d.revenue / d.itemsSold : 0;
  d.avgProfitPerItem = d.itemsSold > 0 ? d.grossProfit / d.itemsSold : 0;
  d.returnOnCost = d.cogs > 0 ? (d.grossProfit / d.cogs) * 100 : null;
  return { ...res, data: d };
}
