// One FINN configuration (card): all its colour variants together.
import { all, get } from "../db.ts";
import { latestCompleteSnapshot, latestSnapshot, shiftDay } from "./explore.ts";

export type ConfigCar = {
  car_id: string; slug: string | null; color: string | null; color_hex: string | null; picture: string | null;
  trim_name: string | null; equipment_line: string | null; model_year: string | null; fuel: string | null;
  power: number | null; gearshift: string | null; interior_color: string | null; attrs_json: string | null;
  first_seen: string; last_seen: string; live: number;
  price: number | null; price_net: number | null; msrp: number | null; availability: number | null;
  available_from: string | null; lead_days: number | null; label: string | null; shown_as: string | null;
  out30: number | null; price_changes: number; min_price: number | null; max_price: number | null; days: number;
};

export function configCars(brand: string, model: string, configId: string): ConfigCar[] {
  const snap = latestCompleteSnapshot() ?? latestSnapshot();
  if (!snap) return [];
  const d30 = shiftDay(snap.ts.slice(0, 10), -30);
  return all<ConfigCar>(
    `SELECT c.car_id, c.slug, c.color, c.color_hex, c.picture, c.trim_name, c.equipment_line, c.model_year, c.fuel, c.power,
            c.gearshift, c.interior_color, c.attrs_json, c.first_seen, c.last_seen, (c.last_seen >= ?) live,
            o.min_b2c price, o.min_b2b price_net, o.msrp, o.availability, o.available_from, o.lead_days, o.label, o.shown_as,
            (SELECT sum(units_out) FROM daily d WHERE d.car_id = c.car_id AND d.day >= ?) out30,
            (SELECT count(*) FROM events e WHERE e.car_id = c.car_id AND e.type = 'price_change') price_changes,
            (SELECT min(min_b2c) FROM daily d WHERE d.car_id = c.car_id) min_price,
            (SELECT max(min_b2c) FROM daily d WHERE d.car_id = c.car_id) max_price,
            (SELECT count(*) FROM daily d WHERE d.car_id = c.car_id) days
       FROM cars c
       LEFT JOIN snapshots s ON s.ts = c.last_seen
       LEFT JOIN obs o ON o.snapshot_id = s.id AND o.car_id = c.car_id
      WHERE c.brand = ? AND c.model = ? AND c.config_id = ?
      ORDER BY live DESC, o.min_b2c, c.color`,
    snap.ts, d30, brand, model, configId,
  );
}

/** daily rows of all colours: price per colour + summed stock / units out */
export function configDaily(carIds: string[]) {
  if (!carIds.length) return [];
  return all<{ day: string; car_id: string; min_b2c: number | null; availability: number | null; units_out: number | null; lead_days: number | null }>(
    `SELECT day, car_id, min_b2c, availability, units_out, lead_days FROM daily
      WHERE car_id IN (${carIds.map(() => "?").join(",")}) ORDER BY day`,
    ...carIds,
  );
}

/** config id of an offer (for links from the car page) */
export function configOf(carId: string): string | null {
  return get<{ config_id: string | null }>("SELECT config_id FROM cars WHERE car_id = ?", carId)?.config_id ?? null;
}
