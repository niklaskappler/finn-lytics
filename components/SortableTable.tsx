"use client";
// Client part of <Table>: cells are rendered on the server, sorting happens here on
// precomputed primitive sort values. Click a header: ascending (text) / descending (numbers),
// click again: reverse, third click: original order. Headers are buttons (keyboard + aria-sort).
import { useMemo, useState, type ReactNode } from "react";

export type SortVal = string | number | null;
export type SortHead = { key: string; label: ReactNode; extra?: ReactNode; align?: "left" | "right"; sortable: boolean; numeric: boolean };

export default function SortableTable({
  heads, cells, vals, maxHeight,
}: { heads: SortHead[]; cells: ReactNode[][]; vals: SortVal[][]; maxHeight?: number }) {
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);

  const order = useMemo(() => {
    const idx = cells.map((_, i) => i);
    if (!sort) return idx;
    const { col, dir } = sort;
    return idx.sort((a, b) => {
      const x = vals[a][col], y = vals[b][col];
      if (x === null || x === "") return y === null || y === "" ? a - b : 1; // empty always last
      if (y === null || y === "") return -1;
      const c = typeof x === "number" && typeof y === "number"
        ? x - y
        : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: "base" });
      return c === 0 ? a - b : c * dir;
    });
  }, [cells, vals, sort]);

  const click = (i: number) => {
    const h = heads[i];
    const first: 1 | -1 = h.numeric ? -1 : 1;
    setSort((s) => (!s || s.col !== i ? { col: i, dir: first } : s.dir === first ? { col: i, dir: (-first) as 1 | -1 } : null));
  };

  return (
    <div className="overflow-auto" style={maxHeight ? { maxHeight } : undefined}>
      <table className="w-full text-sm">
        <thead className="sticky top-0 z-10 bg-card">
          <tr className="border-b border-border text-left text-xs text-muted">
            {heads.map((h, i) => {
              const active = sort?.col === i;
              const right = h.align === "right";
              return (
                <th
                  key={h.key}
                  aria-sort={active ? (sort!.dir === 1 ? "ascending" : "descending") : undefined}
                  className={`px-2 py-2 font-medium ${right ? "text-right" : ""}`}
                >
                  {h.sortable ? (
                    <span className={`inline-flex items-center gap-0.5 ${right ? "flex-row-reverse" : ""}`}>
                      <button
                        type="button"
                        onClick={() => click(i)}
                        className={`group/s inline-flex items-center gap-1 rounded text-left hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${right ? "flex-row-reverse" : ""} ${active ? "text-foreground" : ""}`}
                      >
                        <span>{h.label}</span>
                        <span aria-hidden className={`text-[10px] ${active ? "" : "opacity-0 group-hover/s:opacity-50"}`}>
                          {active ? (sort!.dir === 1 ? "▲" : "▼") : "▲▼"}
                        </span>
                      </button>
                      {h.extra}
                    </span>
                  ) : <>{h.label}{h.extra}</>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {order.map((ri) => (
            <tr key={ri} className="border-b border-border/60 last:border-0 hover:bg-background/60">
              {cells[ri].map((c, ci) => (
                <td key={heads[ci].key} className={`px-2 py-1.5 ${heads[ci].align === "right" ? "text-right tabular" : ""}`}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
