// List of predefined analyses shown on /insights (?a=<slug>).
import type { Analysis } from "./types";
import { catalogue, mix } from "./catalogue";
import { leasing, b2b, terms, mileage } from "./pricing";
import { promos } from "./promos";
import { demand, delivery, lifetime } from "./demand";
import { behavior } from "./behavior";
import { timing } from "./timing";
import { seasonality } from "./seasonality";
import { downpayment } from "./downpayment";
import { revenue } from "./revenue";

export const ANALYSES: Analysis[] = [catalogue, mix, leasing, b2b, terms, mileage, downpayment, promos, demand, revenue, delivery, lifetime, behavior, timing, seasonality];

export const analysisBySlug = (slug: string | undefined) => ANALYSES.find((a) => a.slug === slug) ?? ANALYSES[0];
