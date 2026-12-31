// Shared result types for predefined analyses (rendered by components/analytics/Blocks.tsx).
import type { ChartSeries, ChartBand, ValueFormat } from "@/components/TimeChart";
import type { Locale, TFunction } from "@/lib/i18n/config";
import type { Formatters } from "@/lib/i18n/format";

/** i18n context passed into every analysis: all user-visible text goes through `t`, numbers/dates through `fmt`. */
export type Ctx = { t: TFunction; fmt: Formatters; locale: Locale };

export type ColFmt = "eur" | "eur2" | "pct" | "spct" | "num" | "int" | "date" | "text" | "car" | "brand" | "model" | "ratio";
/** `info` = glossary id → ⓘ tooltip in the column header. */
export type Col = { key: string; label: string; fmt?: ColFmt; align?: "left" | "right"; info?: string };

type Common = { title: string; subtitle?: string; info?: string; /** 2 = full width */ span?: 1 | 2 };

export type ChartBlock = Common & {
  kind: "chart";
  data: Record<string, unknown>[];
  x?: string;
  series: ChartSeries[];
  bands?: ChartBand[];
  format?: ValueFormat;
  height?: number;
  yDomain?: [number | "auto" | "dataMin", number | "auto" | "dataMax"];
  referenceX?: string;
  referenceLabel?: string;
  /** default false: null rows (missing days) render as gaps */
  connectNulls?: boolean;
};
export type TableBlock = Common & {
  kind: "table";
  rows: Record<string, unknown>[];
  columns: Col[];
  maxHeight?: number;
};
/** Weekday × hour style grid; `v` drives a sequential single-hue color, `tip` is the cell tooltip. */
export type HeatmapBlock = Common & {
  kind: "heatmap";
  rowLabels: string[];
  colLabels: string[];
  cells: { v: number | null; label: string; tip: string; weak?: boolean }[][];
  legend?: string;
  /** small multiple: smaller cells, no numbers */
  compact?: boolean;
};
export type StatsBlock = { kind: "stats"; items: { label: string; value: string; hint?: string; info?: string }[] };
export type NoteBlock = { kind: "note"; text: string; title?: string; info?: string; links?: { href: string; label: string }[]; tone?: "muted" | "accent" };
export type Block = ChartBlock | TableBlock | HeatmapBlock | StatsBlock | NoteBlock;

export type AnalysisResult = { takeaways: string[]; blocks: Block[] };
export type AnalysisParams = Record<string, string | undefined>;
/**
 * Texts live in lib/i18n/messages/analytics.ts under `analytics.<slug>.{title,short,what,read,caveats}`.
 * Option labels are message keys.
 */
export type Analysis = {
  slug: string;
  /** glossary ids linked from the analysis page */
  glossary: string[];
  /** optional option switches shown as pills: param name -> [value, label key][] */
  options?: { param: string; label: string; values: [string, string][] }[];
  /** shows a from/to date form; submitting sets `param` = `value` (e.g. period=custom) */
  range?: { param: string; value: string };
  run: (p: AnalysisParams, ctx: Ctx) => AnalysisResult;
};
