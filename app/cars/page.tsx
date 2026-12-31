import Link from "next/link";
import { Card, PageHeader, Pill, Table, brandHref, carHref, modelHref, Thumb } from "@/components/ui";
import { ColorDot, EmptyDb } from "@/components/explore/bits";
import CarFilters from "@/components/explore/CarFilters";
import CatalogTree from "@/components/explore/CatalogTree";
import { catalogTree } from "@/lib/queries/catalog";
import { ChangeTxt } from "@/components/explore/PriceHistory";
import { hrefWith, one, type SP } from "@/components/explore/params";
import DpPrice from "@/components/explore/DpPrice";
import { carList, dpOf, facetCombos, hasData, latestDay, type CarListRow } from "@/lib/queries/explore";
import { getI18n } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
const LIMIT = 500;

export default async function CarsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { t, fmt } = await getI18n();
  if (!hasData()) return <div><PageHeader title={t("explore.cars.title")} /><EmptyDb /></div>;
  const brand = one(sp, "brand");
  const sort = one(sp, "sort") ?? "price";
  const dir = one(sp, "dir") === "desc" ? "desc" : "asc";
  const removed = one(sp, "removed") === "1";
  const rows = carList(
    { brand, model: one(sp, "model"), fuel: one(sp, "fuel"), cartype: one(sp, "cartype"), label: one(sp, "label"), avail: one(sp, "avail") === "1", q: one(sp, "q"), removed, sort, dir },
    latestDay(),
  );
  const units = rows.reduce((a, r) => a + (r.live ? r.availability ?? 0 : 0), 0);
  const view = one(sp, "view") === "list" ? "list" : "tree"; // ?view=list: previous flat table (no longer linked)
  const tree = view === "tree"
    ? catalogTree({ brand, model: one(sp, "model"), fuel: one(sp, "fuel"), cartype: one(sp, "cartype"), label: one(sp, "label"), avail: one(sp, "avail") === "1", q: one(sp, "q"), removed, removedDays: 36500 })
    : [];
  const narrow = tree.length <= 3 || !!one(sp, "q");

  const sortHead = (key: string, label: string) => {
    const active = sort === key;
    const next = active && dir === "asc" ? "desc" : "asc";
    return <Link href={hrefWith("/cars", sp, { sort: key, dir: active ? next : key === "first" || key === "avail" ? "desc" : "asc" })} className={active ? "text-foreground" : "hover:text-foreground"}>{label}{active ? (dir === "asc" ? " ↑" : " ↓") : ""}</Link>;
  };
  type Col = { key: string; label: string; align?: "left" | "right"; info?: string; render?: (r: CarListRow) => React.ReactNode };
  const cols = [
    { key: "brand", label: t("explore.cars.brandModel"), render: (r: CarListRow) => (
      <div className="flex min-w-56 items-center gap-2">
      <Link href={carHref(r.car_id, r.brand, r.model)} className="shrink-0"><Thumb src={r.picture} alt={`${r.brand} ${r.model} ${r.color ?? ""}`} /></Link>
      <div>
        <Link href={brandHref(r.brand)} className="font-medium hover:underline">{r.brand}</Link>{" "}
        <Link href={modelHref(r.brand, r.model)} className="hover:underline">{r.model}</Link>
        <div className="text-xs text-muted"><ColorDot hex={r.color_hex} />{[r.trim_name, r.equipment_line, r.color].filter(Boolean).join(" · ")}</div>
        <div className="font-mono text-[11px] text-muted">uid {r.car_id}{r.shown_as ? <span className="ml-1.5 font-sans"><Pill>{t("explore.colorOption")}</Pill></span> : null}</div>
      </div>
      </div>
    ) },
    { key: "fuel", label: t("explore.fuel"), render: (r: CarListRow) => <span className="text-xs">{r.fuel ?? "–"}<div className="text-muted">{r.cartype ?? ""}{r.power ? ` · ${t("explore.hp", { v: r.power })}` : ""}</div></span> },
    { key: "price", label: t("explore.abPrice"), align: "right", info: "ab_price", render: (r: CarListRow) => <span className="whitespace-nowrap font-medium">{fmt.eur(r.min_b2c)}<div className="text-xs font-normal text-muted">{t("explore.net")} {fmt.eur(r.min_b2b)}</div><div><DpPrice dp={dpOf(r)} /></div></span> },
    { key: "b2c_12", label: t("explore.term.12"), align: "right", info: "term_price", render: (r: CarListRow) => fmt.eur(r.b2c_12) },
    { key: "lf", label: t("explore.leasingFactor"), align: "right", info: "leasing_factor", render: (r: CarListRow) => fmt.num(r.lf, 2) },
    { key: "chg30", label: t("explore.chg30"), align: "right", render: (r: CarListRow) => <ChangeTxt v={r.chg30} /> },
    { key: "avail", label: t("explore.available"), align: "right", info: "availability", render: (r: CarListRow) => <span>{fmt.num(r.availability)}{r.lead_days != null && <div className="text-xs text-muted">{r.lead_days <= 0 ? t("explore.cars.immediately") : t("explore.cars.inDays", { n: r.lead_days })}</div>}</span> },
    { key: "label", label: t("explore.label"), render: (r: CarListRow) => (r.label ? <Pill tone={r.label === "Reduziert" ? "down" : "accent"}>{r.label}</Pill> : null) },
    { key: "first", label: t("explore.firstSeen"), align: "right", render: (r: CarListRow) => <span className="text-xs">{fmt.date(r.first_seen?.slice(0, 10))}{!r.live && <div className="text-up">{t("explore.removedOn", { d: fmt.date(r.last_seen?.slice(0, 10)) })}</div>}</span> },
    { key: "go", label: "", render: (r: CarListRow) => <Link href={carHref(r.car_id, r.brand, r.model)} className="text-accent hover:underline">{t("explore.details")}</Link> },
  ] as Col[];
  const sortable: Record<string, string> = { brand: "brand", price: "price", lf: "lf", chg30: "chg30", avail: "avail", first: "first" };

  return (
    <div className="space-y-4">
      <PageHeader title={t("explore.cars.title")} subtitle={`${t("explore.nOffers", { n: rows.length, nf: fmt.num(rows.length) })}${removed ? ` ${t("explore.cars.inclRemovedParen")}` : ""} · ${t("explore.cars.unitsAvail", { v: fmt.num(units) })}`} />
      <CarFilters
        combos={facetCombos()}
        initial={{ brand, model: one(sp, "model"), fuel: one(sp, "fuel"), cartype: one(sp, "cartype"), label: one(sp, "label") }}
        q={one(sp, "q")}
        avail={one(sp, "avail") === "1"}
        removed={removed}
        hidden={{ sort, dir, view: view === "list" ? "list" : undefined }}
      />
      <Card
        title={view === "tree" ? t("explore.tree.title") : undefined}
        subtitle={view === "tree" ? t("explore.tree.sub") : undefined}
        
      >
        {view === "tree" ? (
          <CatalogTree key={JSON.stringify(sp)} models={tree} expand={one(sp, "q") ? "all" : narrow ? "models" : "none"} />
        ) : (<>
        <Table
          rows={rows.slice(0, LIMIT)}
          sortable={false}
          empty={t("explore.cars.noRows")}
          columns={cols.map((c) => (sortable[c.key] ? { ...c, label: sortHead(sortable[c.key], c.label) as unknown as string } : c))}
        />
        {rows.length > LIMIT && <div className="mt-2 text-xs text-muted">{t("explore.cars.limited", { limit: LIMIT, n: fmt.num(rows.length) })}</div>}
        </>)}
      </Card>
    </div>
  );
}
