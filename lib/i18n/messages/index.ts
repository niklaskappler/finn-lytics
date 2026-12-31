import type { Locale, Messages } from "../config.ts";
import common from "./common.ts";
import explore from "./explore.ts";
import analytics from "./analytics.ts";
import tools from "./tools.ts";

const NS = [common, explore, analytics, tools];
export const MESSAGES: Record<Locale, Messages> = {
  de: Object.assign({}, ...NS.map((n) => n.de)),
  en: Object.assign({}, ...NS.map((n) => n.en)),
};
