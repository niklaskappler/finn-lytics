"use client";
// Global "no data collected" periods (no snapshot at all), shared with every chart so that a chart gap
// can be told apart: grey = nothing was scraped · hatched = scraped, but the offer/config/model was not listed.
import { createContext, useContext, type ReactNode } from "react";

/** [startMs, endMs) intervals without any snapshot (UTC hours) */
const Ctx = createContext<[number, number][]>([]);

export function ChartDataProvider({ spans, children }: { spans: [number, number][]; children: ReactNode }) {
  return <Ctx.Provider value={spans}>{children}</Ctx.Provider>;
}
export const useNoDataSpans = () => useContext(Ctx);
