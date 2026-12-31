import { notFound, redirect } from "next/navigation";
import { carHref } from "@/components/ui";
import { carById, carIdForSlug } from "@/lib/queries/explore";

export const dynamic = "force-dynamic";

// Old / short offer URLs (/cars/<uid> or /cars/<FINN slug>) -> /brands/<brand>/<model>/<uid>
export default async function CarRedirect({ params }: { params: Promise<{ id: string }> }) {
  const id = decodeURIComponent((await params).id);
  const car = carById(id) ?? (() => { const to = carIdForSlug(id); return to ? carById(to) : undefined; })();
  if (!car) notFound();
  redirect(carHref(car.car_id, car.brand, car.model));
}
