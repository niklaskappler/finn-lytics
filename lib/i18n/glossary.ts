// Glossary of metrics & methodology (lead-owned). Use <InfoTip id="..."/> next to a metric and
// link to /glossary#<id>. Texts must match how the metric is actually computed in the code.
import type { Locale } from "./config.ts";

export type GlossaryGroup = "price" | "index" | "stock" | "data" | "forecast";
type Text = { term: string; short: string; formula?: string; read?: string; example?: string; caveats?: string };
export type GlossaryEntry = { id: string; group: GlossaryGroup; usedIn: string[]; de: Text; en: Text };

export const GLOSSARY: GlossaryEntry[] = [
  // ---------------------------------------------------------------- prices
  {
    id: "dp_price", group: "price", usedIn: ["/cars", "/brands"],
    de: {
      term: "finn.com-Preis (mit Anzahlung)",
      short: "Der „ab … €“-Preis, den finn.com anzeigt: Monatsrate bei einer festen Anzahlung, die FINN auf die Laufzeit verteilt.",
      formula: "Preis − (Anzahlung + Anzahlungsrabatt) ÷ Laufzeit in Monaten; Geschäftskunden: (Anzahlung + Rabatt) ÷ 1,19. Aktuell 1.500 € + 120 € → −135 €/Monat bei 12, −270 € bei 6, −68 € bei 24 Monaten.",
      read: "Über die Laufzeit zahlt man mit Anzahlung immer genau den Rabatt weniger (aktuell 120 €) – egal welche Laufzeit. Dafür sind 1.500 € sofort fällig. ≈ = rekonstruiert: wo die Rohdaten den Anzahlungspreis nicht enthielten, ist er mit der Formel berechnet (stimmt für alle geprüften gelieferten Preise: privat exakt, geschäftlich ±1 €).",
      caveats: "Anzahlung und Rabatt haben sich geändert (1.200 € bis Feb. 2025, Rabatt erst ab Mai 2026). Änderungen daran verschieben den finn.com-Preis aller Angebote gleichzeitig, ohne dass sich die eigentliche Monatsrate ändert – für Preisanalysen daher den ab-Preis ohne Anzahlung verwenden.",
    },
    en: {
      term: "finn.com price (with down payment)",
      short: "The “from … €” price finn.com displays: monthly rate with a fixed down payment that FINN spreads over the term.",
      formula: "price − (down payment + down-payment discount) ÷ term in months; business: (down payment + discount) ÷ 1.19. Currently €1,500 + €120 → −€135/month at 12, −€270 at 6, −€68 at 24 months.",
      read: "Over the term you always pay exactly the discount less with a down payment (currently €120), whatever the term – but €1,500 are due upfront. ≈ = reconstructed: where the raw data lacked the down-payment price it is computed by the formula (matches all checked delivered prices: private exact, business ±1 €).",
      caveats: "Down payment and discount have changed (€1,200 until Feb 2025, discount only since May 2026). Such changes shift the finn.com price of all offers at once without the actual monthly rate changing – use the from-price without down payment for price analyses.",
    },
  },
  {
    id: "ab_price", group: "price", usedIn: ["/", "/cars", "/brands"],
    de: {
      term: "ab-Preis",
      short: "Günstigste buchbare Monatsrate eines Angebots über alle verfügbaren Laufzeiten (brutto, Privatkunden).",
      formula: "min(b2c_6, b2c_12, b2c_18, b2c_24, …) – nur Laufzeiten, die laut available_terms tatsächlich buchbar sind.",
      read: "Monatsrate OHNE Anzahlung. finn.com zeigt als „ab X €“ dagegen den Preis MIT Anzahlung (siehe finn.com-Preis) – der liegt aktuell 135 € (12 Monate) darunter. Für Marken/Modelle zeigen wir Minimum, Durchschnitt und Maximum der ab-Preise aller Angebote eines Tages.",
      caveats: "Kommt eine längere (günstigere) Laufzeit hinzu, sinkt der ab-Preis, ohne dass sich ein Preis geändert hat. Für saubere Vergleiche eine feste Laufzeit wählen.",
    },
    en: {
      term: "“From” price (ab-Preis)",
      short: "Cheapest bookable monthly rate of an offer across all available terms (gross, private customers).",
      formula: "min(b2c_6, b2c_12, b2c_18, b2c_24, …) – only terms that are actually bookable according to available_terms.",
      read: "Monthly rate WITHOUT down payment. finn.com's “from X €” is the price WITH down payment (see finn.com price) – currently €135 (12 months) lower. For brands/models we show the minimum, average and maximum of all offers' from-prices per day.",
      caveats: "When a longer (cheaper) term becomes available, the from-price drops without any price change. Pick a fixed term for clean comparisons.",
    },
  },
  {
    id: "term_price", group: "price", usedIn: ["/cars", "/brands", "/insights?a=terms"],
    de: {
      term: "Laufzeitpreis (6 / 12 / 18 / 24 M)",
      short: "Monatsrate für eine feste Abo-Laufzeit.",
      read: "Ideal für Vergleiche über die Zeit, weil sich die Laufzeit nicht ändert.",
      caveats: "Nicht jedes Angebot hat jede Laufzeit (Dez. 2026: 12 M ≈ 66 %, 6 M ≈ 45 %, 18/24 M ≈ 10 % der Angebote). Aggregate über eine feste Laufzeit enthalten nur Angebote mit dieser Laufzeit.",
    },
    en: {
      term: "Term price (6 / 12 / 18 / 24 months)",
      short: "Monthly rate for a fixed subscription term.",
      read: "Best for comparisons over time because the term stays fixed.",
      caveats: "Not every offer has every term (Dec 2026: 12 m ≈ 66 %, 6 m ≈ 45 %, 18/24 m ≈ 10 % of offers). Aggregates on a fixed term only include offers that have that term.",
    },
  },
  {
    id: "gross_net", group: "price", usedIn: ["/cars", "/brands", "/insights?a=b2b-vs-b2c"],
    de: {
      term: "Brutto (B2C) / Netto (B2B)",
      short: "B2C = Preis für Privatkunden inkl. 19 % MwSt., B2B = Preis für Geschäftskunden ohne MwSt.",
      formula: "In den Daten gilt b2c = round(b2b × 1,19) für 100 % der Preise.",
      read: "Geschäftskunden erhalten keinen zusätzlichen Rabatt – der Unterschied ist ausschließlich die Mehrwertsteuer.",
      caveats: "Die beiden Scraper-Aufrufe (finn-b2b-portal / ops_b2c_customerportal) liefern identische Daten; beide Preise stecken in jedem Datensatz.",
    },
    en: {
      term: "Gross (B2C) / Net (B2B)",
      short: "B2C = price for private customers incl. 19 % VAT, B2B = price for business customers excl. VAT.",
      formula: "In the data b2c = round(b2b × 1.19) holds for 100 % of prices.",
      read: "Business customers get no extra discount – the difference is VAT only.",
      caveats: "Both scraper calls (finn-b2b-portal / ops_b2c_customerportal) return identical data; every record carries both prices.",
    },
  },
  {
    id: "price_band", group: "price", usedIn: ["/cars", "/brands"],
    de: {
      term: "Preisverlauf (Minimum / Durchschnitt / Spanne)",
      short: "Tageswerte im idealo-Stil: Linie für günstigstes Angebot, gestrichelt der Durchschnitt, Fläche = Spanne von günstigstem bis teuerstem Angebot.",
      formula: "Pro Tag der letzte stündliche Wert je Angebot; daraus min / avg / max über alle Angebote der Marke bzw. des Modells.",
      read: "Stufen zeigen echte Preisänderungen. Ein Sprung im Minimum kann auch bedeuten, dass das günstigste Angebot verschwunden ist – dafür den Preisindex prüfen.",
      caveats: "Der Durchschnitt unterliegt dem Mix-Effekt (siehe dort).",
    },
    en: {
      term: "Price history (minimum / average / range)",
      short: "Daily values, idealo style: line for the cheapest offer, dashed average, shaded area = range from cheapest to most expensive offer.",
      formula: "Per day the last hourly value per offer; then min / avg / max over all offers of the brand or model.",
      read: "Steps are real price changes. A jump in the minimum can also mean the cheapest offer disappeared – check the price index for that.",
      caveats: "The average is subject to the mix effect (see there).",
    },
  },
  {
    id: "strike_discount", group: "price", usedIn: ["/insights?a=promotions", "/cars"],
    de: {
      term: "Streichpreis-Rabatt",
      short: "Rabatt gegenüber dem von FINN durchgestrichen angezeigten Vorher-Preis (Felder *_old).",
      formula: "(Streichpreis − aktueller Preis) / Streichpreis × 100",
      read: "Zeigt, wie stark ein als „Reduziert“ markiertes Angebot rabattiert ist (Dez. 2026: Ø ≈ 7 %, max ≈ 22 %).",
      caveats: "Der Streichpreis ist FINNs Referenzwert, nicht zwingend ein früher tatsächlich verlangter Preis.",
    },
    en: {
      term: "Strike-through discount",
      short: "Discount versus the crossed-out “before” price FINN shows (fields *_old).",
      formula: "(strike-through price − current price) / strike-through price × 100",
      read: "Shows how deep an offer labelled “Reduziert” is discounted (Dec 2026: avg ≈ 7 %, max ≈ 22 %).",
      caveats: "The strike-through price is FINN's reference value, not necessarily a price actually charged before.",
    },
  },
  // ---------------------------------------------------------------- indices
  {
    id: "like_for_like_index", group: "index", usedIn: ["/", "/brands", "/forecasts"],
    de: {
      term: "Preisindex (like-for-like)",
      short: "Misst echte Preisänderungen identischer Angebote – unabhängig davon, welche Autos neu dazukommen oder verschwinden. Basis 100 = Beginn des Zeitraums.",
      formula: "Für jeden Tag: Verhältnis Preis(heute) / Preis(vorheriger Tag) für jedes Angebot, das an beiden Tagen gelistet war (auf 0,5–2 begrenzt gegen Ausreißer). Davon das geometrische Mittel; die Tageswerte werden zu einer Indexreihe verkettet.",
      read: "90 bedeutet: dieselben Autos sind im Schnitt 10 % günstiger als am Starttag. Fällt der Durchschnittspreis, der Index aber nicht, liegt es am Sortiment (Mix), nicht an Preissenkungen.",
      example: "BMW X1, 90 Tage: Index −11 % – FINN hat die Raten bestehender X1-Angebote tatsächlich gesenkt.",
      caveats: "Über lange Datenlücken (z. B. Aug 2025 → Nov 2026) wird nur mit den wenigen Angeboten verkettet, die vorher und nachher existieren – dort vorsichtig interpretieren.",
    },
    en: {
      term: "Price index (like-for-like)",
      short: "Measures real price changes of identical offers – independent of which cars are added or removed. Base 100 = start of the range.",
      formula: "For each day: ratio price(today) / price(previous day) for every offer listed on both days (clamped to 0.5–2 against outliers). Take the geometric mean; chain the daily values into an index series.",
      read: "90 means the same cars are on average 10 % cheaper than on the start day. If the average price falls but the index doesn't, the catalogue mix changed – not the prices.",
      example: "BMW X1, 90 days: index −11 % – FINN really lowered the rates of existing X1 offers.",
      caveats: "Across long data gaps (e.g. Aug 2025 → Nov 2026) the chain relies on the few offers present before and after – interpret with care.",
    },
  },
  {
    id: "mix_effect", group: "index", usedIn: ["/", "/brands"],
    de: {
      term: "Mix-Effekt",
      short: "Veränderung eines Durchschnitts, die nur daher kommt, dass sich die Zusammensetzung des Angebots ändert.",
      read: "Kommen viele günstige Kleinwagen hinzu, sinkt der Durchschnittspreis – obwohl kein einziger Preis gesenkt wurde. Deshalb zeigen wir zusätzlich den like-for-like Preisindex.",
    },
    en: {
      term: "Mix effect",
      short: "Change in an average caused only by a change in the composition of the catalogue.",
      read: "If many cheap small cars are added, the average price falls – although no single price was cut. That's why we also show the like-for-like price index.",
    },
  },
  {
    id: "leasing_factor", group: "index", usedIn: ["/cars", "/insights?a=leasing-factor"],
    de: {
      term: "Leasingfaktor",
      short: "Monatsrate in Prozent des Listenpreises (UVP) – macht Autos unterschiedlicher Preisklassen vergleichbar.",
      formula: "Monatsrate (b2c_12 bzw. ab-Preis) / UVP × 100",
      read: "Niedriger = mehr Auto fürs Geld. Bei FINN liegt der Median bei ≈ 1,1 %; Elektroautos ≈ 1,4 %, Diesel ≈ 1,0 %.",
      example: "UVP 40.000 €, Rate 440 €/Monat → Faktor 1,1.",
      caveats: "Beim Abo sind Versicherung, Steuer, Wartung und Reifen inklusive – der Faktor ist daher höher als bei klassischem Leasing und nicht direkt vergleichbar.",
    },
    en: {
      term: "Leasing factor",
      short: "Monthly rate as a percentage of the list price (MSRP) – makes cars of different price classes comparable.",
      formula: "monthly rate (b2c_12 or from-price) / MSRP × 100",
      read: "Lower = more car for the money. FINN's median is ≈ 1.1 %; electric ≈ 1.4 %, diesel ≈ 1.0 %.",
      example: "MSRP 40,000 €, rate 440 €/month → factor 1.1.",
      caveats: "Subscriptions include insurance, tax, maintenance and tyres – the factor is therefore higher than for classic leasing and not directly comparable.",
    },
  },
  {
    id: "term_premium", group: "index", usedIn: ["/insights?a=terms"],
    de: {
      term: "Laufzeit-Aufschlag",
      short: "Wie viel teurer eine kürzere Laufzeit pro Monat ist.",
      formula: "Preis(6 M) / Preis(12 M) − 1 für dasselbe Angebot; analog 24 M vs 12 M.",
      read: "Dez. 2026: 6 Monate kosten im Mittel ≈ 41 % mehr pro Monat als 12 Monate, 24 Monate ≈ 7 % weniger.",
    },
    en: {
      term: "Term premium",
      short: "How much more expensive a shorter term is per month.",
      formula: "price(6 m) / price(12 m) − 1 for the same offer; likewise 24 m vs 12 m.",
      read: "Dec 2026: 6 months cost on average ≈ 41 % more per month than 12 months, 24 months ≈ 7 % less.",
    },
  },
  {
    id: "km_package", group: "index", usedIn: ["/insights?a=mileage", "/cars"],
    de: {
      term: "Kilometerpakete",
      short: "Monatlicher Aufpreis für ein größeres Kilometerpaket (extra_1000 … extra_5000) und Preis pro Mehrkilometer (extra_km_price).",
      formula: "Preis je 1.000 km = Paketaufpreis / (Paket-km / 1.000)",
      read: "Größere Pakete werden bei FINN pro Kilometer teurer, nicht günstiger – wer viel fährt, zahlt überproportional.",
    },
    en: {
      term: "Mileage packages",
      short: "Monthly surcharge for a larger mileage package (extra_1000 … extra_5000) and the price per extra kilometre (extra_km_price).",
      formula: "price per 1,000 km = package surcharge / (package km / 1,000)",
      read: "At FINN bigger packages get more expensive per km, not cheaper – high-mileage drivers pay disproportionately.",
    },
  },
  {
    id: "price_cut_rate", group: "index", usedIn: ["/insights?a=pricing-behavior"],
    de: {
      term: "Preissenkungsrate",
      short: "Anzahl Preissenkungen je 1.000 Angebotstage – vergleichbar zwischen Gruppen unterschiedlicher Größe.",
      formula: "Preissenkungen in der Gruppe / Summe der Tage, die Angebote der Gruppe gelistet waren × 1.000",
      read: "Ältere Angebote werden deutlich öfter gesenkt (nach 60+ Tagen ≈ 3× so oft wie in der ersten Woche); der Lagerbestand spielt kaum eine Rolle.",
    },
    en: {
      term: "Price cut rate",
      short: "Number of price cuts per 1,000 offer-days – comparable across groups of different size.",
      formula: "price cuts in the group / total days the group's offers were listed × 1,000",
      read: "Older offers are cut much more often (after 60+ days ≈ 3× as often as in the first week); stock level barely matters.",
    },
  },
  // ---------------------------------------------------------------- stock & demand
  {
    id: "config", group: "stock", usedIn: ["/brands", "/cars"],
    de: {
      term: "Konfiguration (FINN-Karte)",
      short: "Ein Fahrzeug-Angebot, wie FINN es als Karte zeigt: gleiche Ausstattung, Innenraum, Pakete und Laufzeiten – in mehreren Außenfarben.",
      formula: "Alle uids, die FINN in einer color_list zusammenfasst. Kennung = kleinste uid der Gruppe („Karte 44953“).",
      read: "Jede Farbe ist ein eigenes Angebot (uid) mit eigenem Preis und Bestand; die Konfiguration fasst sie zusammen.",
      caveats: "Vor dem 29.12.2026 enthalten die Rohdaten keine Farblisten. Ältere Angebote werden über identische Merkmale (Ausstattung, Pakete, Innenraum, Felgen) zugeordnet.",
    },
    en: {
      term: "Configuration (FINN card)",
      short: "One vehicle offer as FINN shows it as a card: same equipment, interior, packages and terms – in several exterior colours.",
      formula: "All uids FINN groups in one color_list. Id = lowest uid of the group (“card 44953”).",
      read: "Each colour is an offer of its own (uid) with its own price and stock; the configuration groups them.",
      caveats: "Raw data before 2026-12-29 has no colour lists. Older offers are assigned via identical attributes (equipment, packages, interior, wheels).",
    },
  },
  {
    id: "turnover", group: "stock", usedIn: ["/brands"],
    de: {
      term: "Abgangsquote",
      short: "Wie schnell sich der Bestand dreht: Abgänge der letzten 30 Tage im Verhältnis zum durchschnittlichen Bestand.",
      formula: "Σ Abgänge 30 T ÷ ⌀ täglicher Bestand 30 T",
      read: "100 % = rechnerisch wurde der gesamte Bestand einmal in 30 Tagen „abgegeben“. Hohe Quote bei kleinem Bestand = knapp; niedrige Quote bei großem Bestand = viel Auswahl, eher Preisspielraum.",
      caveats: "Abgänge sind Bestandsrückgänge, keine bestätigten Buchungen. Bestand, der gleichzeitig nachgefüllt wird, ist unsichtbar.",
    },
    en: {
      term: "Turnover rate",
      short: "How fast stock turns: units out in the last 30 days relative to average stock.",
      formula: "Σ units out 30 d ÷ avg daily stock 30 d",
      read: "100 % = the whole stock was “taken” once in 30 days. High rate on small stock = scarce; low rate on large stock = plenty of choice, more room on price.",
      caveats: "Units out are stock decreases, not confirmed bookings. Stock refilled at the same time is invisible.",
    },
  },
  {
    id: "availability", group: "stock", usedIn: ["/", "/cars", "/brands"],
    de: {
      term: "Verfügbarkeit (Stück)",
      short: "Anzahl verfügbarer Fahrzeuge eines Angebots laut FINN (Feld availability), für Marken/Modelle summiert.",
      caveats: "FINN zeigt nie 0 Stück an: Ist ein Angebot ausverkauft, verschwindet es aus dem Katalog. „Entfernt“ heißt daher meist „ausverkauft“.",
    },
    en: {
      term: "Availability (units)",
      short: "Number of available cars of an offer according to FINN (field availability), summed for brands/models.",
      caveats: "FINN never shows 0 units: a sold-out offer disappears from the catalogue. “Removed” therefore usually means “sold out”.",
    },
  },
  {
    id: "units_out", group: "stock", usedIn: ["/insights?a=demand", "/forecasts", "/cars"],
    de: {
      term: "Abgänge (Nachfrage-Schätzung)",
      short: "Summe aller Rückgänge der Verfügbarkeit zwischen zwei aufeinanderfolgenden Beobachtungen – Näherung für abgeschlossene Abos bzw. Reservierungen.",
      formula: "Σ max(0, Verfügbarkeit(vorher) − Verfügbarkeit(jetzt)) je Angebot; Zugänge (Restock) werden separat gezählt.",
      read: "Hohe Werte = viel Nachfrage. Dez. 2026: ≈ 200 Fahrzeuge pro Tag.",
      caveats: "Schätzung: Stornos, Umbuchungen und interne Verschiebungen sehen gleich aus. Wenn ein Angebot komplett verschwindet, wird der Restbestand nicht als Abgang gezählt. Über eine Datenlücke hinweg erscheint die Veränderung am nächsten beobachteten Tag.",
    },
    en: {
      term: "Units out (demand estimate)",
      short: "Sum of all availability decreases between consecutive observations – a proxy for subscriptions or reservations.",
      formula: "Σ max(0, availability(before) − availability(now)) per offer; increases (restock) are counted separately.",
      read: "High values = strong demand. Dec 2026: ≈ 200 cars per day.",
      caveats: "Estimate: cancellations, rebookings and internal moves look the same. When an offer disappears entirely, its remaining stock is not counted as units out. Across a data gap the change shows up on the next observed day.",
    },
  },
  {
    id: "sell_through", group: "stock", usedIn: ["/insights?a=demand"],
    de: {
      term: "Abverkaufsquote (Sell-through)",
      short: "Wie schnell der Bestand abfließt.",
      formula: "Abgänge der letzten 30 Tage / durchschnittliche Verfügbarkeit in diesem Zeitraum",
      read: "0,5 = die Hälfte des typischen Bestands ging in 30 Tagen weg; > 1 = der Bestand wurde mehr als einmal umgeschlagen.",
    },
    en: {
      term: "Sell-through",
      short: "How fast stock flows out.",
      formula: "units out in the last 30 days / average availability over that period",
      read: "0.5 = half of the typical stock went out within 30 days; > 1 = stock turned over more than once.",
    },
  },
  {
    id: "lead_time", group: "stock", usedIn: ["/cars", "/insights?a=delivery"],
    de: {
      term: "Lieferzeit",
      short: "Tage bis zur frühestmöglichen Übergabe.",
      formula: "available_from − Tag der Beobachtung",
      read: "Dez. 2026: Median ≈ 18 Tage; Ford am schnellsten, MINI am langsamsten.",
    },
    en: {
      term: "Lead time",
      short: "Days until the earliest possible handover.",
      formula: "available_from − day of observation",
      read: "Dec 2026: median ≈ 18 days; Ford fastest, MINI slowest.",
    },
  },
  {
    id: "relisting", group: "stock", usedIn: ["/", "/changes", "/insights?a=catalogue"],
    de: {
      term: "Neu vs. wieder gelistet",
      short: "„Neu (erstmals)“ = Angebot/Modell/Marke wurde noch nie gesehen. „Wieder da“ = war schon einmal gelistet, dann verschwunden.",
      read: "FINN nimmt Angebote häufig raus (ausverkauft) und stellt sie später wieder ein – rund 70 % der Neuzugänge sind Wieder-Listungen. Für echte Neuheiten den Filter „nur erstmals neu“ nutzen.",
    },
    en: {
      term: "New vs. relisted",
      short: "“New (first time)” = offer/model/brand never seen before. “Back” = was listed before, then disappeared.",
      read: "FINN often removes offers (sold out) and lists them again later – about 70 % of additions are relistings. Use the “first time only” filter for real novelties.",
    },
  },
  {
    id: "lifetime", group: "stock", usedIn: ["/insights?a=lifetime"],
    de: {
      term: "Listungsdauer",
      short: "Wie lange ein Angebot im Katalog bleibt, bis es verschwindet.",
      read: "Median abgeschlossener Angebote ≈ 11 Tage; gut die Hälfte der neuen Angebote ist nach 30 Tagen noch online.",
      caveats: "Noch gelistete Angebote sind „zensiert“ (Ende unbekannt) und werden in der Überlebenskurve entsprechend berücksichtigt.",
    },
    en: {
      term: "Listing lifetime",
      short: "How long an offer stays in the catalogue until it disappears.",
      read: "Median of ended offers ≈ 11 days; just over half of new offers are still online after 30 days.",
      caveats: "Offers still listed are “censored” (end unknown) and handled accordingly in the survival curve.",
    },
  },
  {
    id: "event_timing", group: "stock", usedIn: ["/insights?a=timing"],
    de: {
      term: "Zeitpunkt-Analyse (Wochentag × Uhrzeit)",
      short: "Wann FINN neue Angebote einstellt, Preise ändert und wann Fahrzeuge abgehen – nach Wochentag, Wochenende vs. Werktag und Tageszeit.",
      formula: "Gezählt werden nur Ereignisse, deren vorheriger Snapshot höchstens 2 h zurückliegt – nur dann ist die Uhrzeit genau bekannt. Normiert je beobachteter Stunde: Ereignisse / Anzahl Stunden-Übergänge mit Daten in diesem Wochentag-×-Stunde-Feld.",
      read: "Dunkle Felder = viel Aktivität. Werte sind Raten (pro beobachteter Stunde), damit Stunden, in denen das Notebook oft aus ist, nicht benachteiligt werden.",
      caveats: "Nachts gibt es wenige Beobachtungen – dort sind die Raten unsicher (Anzahl n beachten). Uhrzeit = Scrape-Zeitpunkt (:36), das Ereignis liegt irgendwann in der Stunde davor.",
    },
    en: {
      term: "Timing analysis (weekday × hour)",
      short: "When FINN lists new offers, changes prices and when cars go out – by weekday, weekend vs. weekday and time of day.",
      formula: "Only events whose previous snapshot is at most 2 h earlier are counted – only then is the time known precisely. Normalised per observed hour: events / number of hour transitions with data in that weekday × hour cell.",
      read: "Dark cells = high activity. Values are rates (per observed hour), so hours when the notebook is often off are not penalised.",
      caveats: "There are few observations at night – rates there are uncertain (check n). Time = scrape time (:36); the event happened sometime in the hour before.",
    },
  },
  {
    id: "price_movers", group: "price", usedIn: ["/", "/changes"],
    de: {
      term: "Größte Preissenkungen / -erhöhungen",
      short: "Angebote mit der größten Veränderung des Preises zwischen Beginn und Ende des gewählten Zeitraums (7 T … gesamte Historie).",
      formula: "(Preis am letzten Tag − Preis am ersten Tag des Zeitraums, an dem das Angebot gelistet war) / Preis am ersten Tag × 100; gleiches Angebot, gleiche Preisbasis (ab-Preis oder feste Laufzeit).",
      caveats: "Beim ab-Preis können neue Laufzeiten eine „Senkung“ erzeugen – für echte Preisänderungen eine feste Laufzeit wählen.",
    },
    en: {
      term: "Biggest price cuts / increases",
      short: "Offers with the largest price change between the start and end of the selected period (7 d … full history).",
      formula: "(price on the last day − price on the first day of the period the offer was listed) / price on the first day × 100; same offer, same price basis (from-price or fixed term).",
      caveats: "With the from-price, newly available terms can create a “cut” – pick a fixed term for real price changes.",
    },
  },
  // ---------------------------------------------------------------- data quality
  {
    id: "snapshot_coverage", group: "data", usedIn: ["/data"],
    de: {
      term: "Snapshot & Abdeckung",
      short: "Ein Snapshot = alle Daten einer Scraping-Stunde. Abdeckung = erfasste Angebote / von der API gemeldete Gesamtzahl.",
      formula: "vollständig, wenn Abdeckung ≥ 95 %",
      read: "Nur vollständige Snapshots werden genutzt, um Neuzugänge und Abgänge zu erkennen. Feb.–Mai 2025 waren die Läufe unvollständig (≈ 50 %), dort gibt es nur Preisänderungen.",
    },
    en: {
      term: "Snapshot & coverage",
      short: "A snapshot = all data of one scraping hour. Coverage = captured offers / total reported by the API.",
      formula: "complete when coverage ≥ 95 %",
      read: "Only complete snapshots are used to detect additions and removals. Feb–May 2025 runs were partial (≈ 50 %), so only price changes are available there.",
    },
  },
  {
    id: "data_gaps", group: "data", usedIn: ["/data", "/cars", "/brands"],
    de: {
      term: "Datenlücken",
      short: "Es wird nichts interpoliert: Zeiten ohne Scraping (Notebook aus) erscheinen in Charts als Lücke = „keine Daten“.",
      read: "Tageswerte nutzen die letzte Beobachtung des Tages – nächtliche Lücken stören daher nicht. Fehlt ein ganzer Tag, ist die Linie dort unterbrochen; in der Stundenansicht bricht sie bei Lücken > 2 h.",
      caveats: "Abgänge über eine Lücke hinweg werden dem nächsten beobachteten Tag zugerechnet. Prognosen überbrücken einzelne fehlende Tage nur intern für die Modellanpassung und verwenden nur Segmente ohne Lücken > 7 Tage.",
    },
    en: {
      term: "Data gaps",
      short: "Nothing is interpolated: periods without scraping (notebook off) appear as gaps in charts = “no data”.",
      read: "Daily values use the last observation of the day, so night gaps don't matter. If a whole day is missing the line breaks there; in hourly views it breaks at gaps > 2 h.",
      caveats: "Units out across a gap are attributed to the next observed day. Forecasts bridge single missing days internally for model fitting only and use only segments without gaps > 7 days.",
    },
  },

  {
    id: "noise_filter", group: "data", usedIn: ["/changes"],
    de: {
      term: "Rauschfilter im Änderungsprotokoll",
      short: "Regeln, damit kurzes Flackern nicht als Änderung zählt.",
      formula: "Entfernt erst, wenn ein Angebot in 2 aufeinanderfolgenden vollständigen Snapshots fehlt. Verschwinden + Wiederkehr innerhalb von 6 h (Angebot) bzw. 24 h (Modell, Marke, Aktion) wird ignoriert. Wert A → B → A innerhalb von 3 h wird ignoriert. Snapshots mit < 85 % der üblichen Angebotszahl gelten als API-Fehler.",
    },
    en: {
      term: "Change-log noise filter",
      short: "Rules so that brief flickering doesn't count as a change.",
      formula: "Removed only when an offer is missing in 2 consecutive complete snapshots. Disappear + return within 6 h (offer) or 24 h (model, brand, promo) is ignored. Value A → B → A within 3 h is ignored. Snapshots with < 85 % of the usual offer count are treated as API glitches.",
    },
  },
  {
    id: "promo_group", group: "data", usedIn: ["/insights?a=promotions", "/cars"],
    de: {
      term: "Aktionen & Labels",
      short: "Aktionen = FINNs product_group-Tags (z. B. BLACKWEEKS, IAA2025). Labels = sichtbare Badges wie „Reduziert“ oder „Schnell verfügbar“.",
      caveats: "Viele Tags sind Altlasten (z. B. winter23) – ein Tag bedeutet nicht automatisch einen aktiven Rabatt.",
    },
    en: {
      term: "Promotions & labels",
      short: "Promotions = FINN's product_group tags (e.g. BLACKWEEKS, IAA2025). Labels = visible badges such as “Reduziert” or “Schnell verfügbar”.",
      caveats: "Many tags are leftovers (e.g. winter23) – a tag doesn't automatically mean an active discount.",
    },
  },
  // ---------------------------------------------------------------- forecasts
  {
    id: "holt_forecast", group: "forecast", usedIn: ["/forecasts", "/cars"],
    de: {
      term: "Prognose (Holt, gedämpfter Trend)",
      short: "Statistische Fortschreibung von Niveau und Trend einer Zeitreihe; der Trend flacht in der Zukunft ab.",
      formula: "Holt-Verfahren (exponentielle Glättung mit Trend) mit Dämpfung φ; α, β, φ per Gitter-Suche über die 1-Schritt-Fehler gewählt. Nur das jüngste lückenlose Datensegment (keine Lücke > 7 Tage) wird verwendet.",
      read: "Gestrichelt = Prognose, Fläche = grobes 95 %-Intervall (RMSE × √Horizont). Je breiter, desto unsicherer.",
      caveats: "Kennt keine Aktionen, neuen Modelle oder Lieferungen – es ist eine Extrapolation, keine Vorhersage von FINNs Plänen.",
    },
    en: {
      term: "Forecast (Holt, damped trend)",
      short: "Statistical extrapolation of a series' level and trend; the trend flattens out over the horizon.",
      formula: "Holt's method (exponential smoothing with trend) with damping φ; α, β, φ chosen by grid search on one-step errors. Only the most recent continuous segment (no gap > 7 days) is used.",
      read: "Dashed = forecast, shaded = rough 95 % interval (RMSE × √horizon). The wider, the more uncertain.",
      caveats: "Knows nothing about campaigns, new models or deliveries – it's an extrapolation, not a prediction of FINN's plans.",
    },
  },
  {
    id: "rmse", group: "forecast", usedIn: ["/forecasts"],
    de: {
      term: "RMSE",
      short: "Typischer Fehler der Ein-Schritt-Prognose in der Einheit der Reihe (z. B. €).",
      formula: "√(Mittelwert der quadrierten Abweichungen zwischen Prognose und tatsächlichem Wert)",
      read: "RMSE 7 € bei einem Durchschnittspreis von 450 € = sehr stabile Reihe.",
    },
    en: {
      term: "RMSE",
      short: "Typical one-step forecast error in the series' unit (e.g. €).",
      formula: "√(mean of squared differences between forecast and actual value)",
      read: "RMSE 7 € at an average price of 450 € = a very stable series.",
    },
  },
  {
    id: "sellout_days", group: "forecast", usedIn: ["/forecasts"],
    de: {
      term: "Tage bis ausverkauft",
      short: "Projektion, wann die Verfügbarkeit eines Angebots 0 erreicht.",
      formula: "Lineare Regression der Verfügbarkeit über die letzten 14 Tage; aktuelle Stückzahl / Abbaurate. Sicherheit: hoch bei ≥ 7 Punkten und R² ≥ 0,7, mittel bei ≥ 5 Punkten und R² ≥ 0,4, sonst niedrig.",
      caveats: "Nachlieferungen werden nicht vorhergesehen.",
    },
    en: {
      term: "Days until sold out",
      short: "Projection of when an offer's availability reaches 0.",
      formula: "Linear regression of availability over the last 14 days; current units / depletion rate. Confidence: high with ≥ 7 points and R² ≥ 0.7, medium with ≥ 5 points and R² ≥ 0.4, otherwise low.",
      caveats: "Restocks are not anticipated.",
    },
  },
  {
    id: "drop_score", group: "forecast", usedIn: ["/forecasts"],
    de: {
      term: "Preissenkungs-Kandidaten (Score)",
      short: "Heuristik 0–100: Welche Angebote am ehesten als nächstes günstiger werden.",
      formula: "Gewichtete Perzentil-Ränge: 35 % hoher Bestand + 25 % lange gelistet + 25 % jüngste Preissenkungen im Modell/Angebot + 15 % lange keine Preisänderung.",
      read: "Basierend auf beobachtetem Verhalten: FINN senkt vor allem ältere Angebote.",
      caveats: "Heuristik, kein trainiertes Modell.",
    },
    en: {
      term: "Price drop candidates (score)",
      short: "Heuristic 0–100: which offers are most likely to get cheaper next.",
      formula: "Weighted percentile ranks: 35 % high stock + 25 % long listed + 25 % recent price cuts in the model/offer + 15 % long time without a price change.",
      read: "Based on observed behaviour: FINN mainly cuts older offers.",
      caveats: "A heuristic, not a trained model.",
    },
  },
  {
    id: "brand_trend", group: "forecast", usedIn: ["/forecasts"],
    de: {
      term: "Marken-Preistrend",
      short: "Steigung des like-for-like Preisindex einer Marke, umgerechnet in % pro 30 Tage.",
      read: "−3 % = die Angebote der Marke werden im Trend um 3 % pro Monat günstiger. R² zeigt, wie gleichmäßig der Trend ist.",
    },
    en: {
      term: "Brand price trend",
      short: "Slope of a brand's like-for-like price index, converted to % per 30 days.",
      read: "−3 % = the brand's offers trend 3 % cheaper per month. R² shows how steady the trend is.",
    },
  },
];

export const GLOSSARY_BY_ID: Record<string, GlossaryEntry> = Object.fromEntries(GLOSSARY.map((g) => [g.id, g]));
export const glossaryText = (id: string, locale: Locale) => GLOSSARY_BY_ID[id]?.[locale];
