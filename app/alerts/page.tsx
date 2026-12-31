// /alerts – rule management + inbox. Hits are written by the importer; the UI manages rules and read flags.
import { PageHeader } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import AlertRules from "@/components/tools/AlertRules";
import AlertInbox from "@/components/tools/AlertInbox";
import PushToggle from "@/components/PushToggle";
import { db } from "@/lib/db";
import { subscriptionCount } from "@/lib/push";
import { listRules, listHits, unreadCount, ruleFormOptions } from "@/components/tools/lib/alerts";

export const dynamic = "force-dynamic";

export default async function AlertsPage() {
  const { t, fmt } = await getI18n();
  const rules = listRules();
  const hits = listHits({ limit: 500 });
  const unread = unreadCount();
  const { cars, brands, fuels } = ruleFormOptions();
  const active = rules.filter((r) => r.enabled).length;
  return (
    <div className="space-y-6">
      <PageHeader
        title={t("tools.alerts.title")}
        subtitle={`${t("tools.alerts.activeRules", { n: active })} · ${t("tools.alerts.unreadCount", { n: fmt.num(unread) })} · ${t("tools.alerts.evaluated")}`}
      />
      <PushToggle initialCount={subscriptionCount(db())} />
      <AlertInbox initialHits={hits} initialUnread={unread} />
      <AlertRules initialRules={rules} cars={cars} brands={brands} fuels={fuels} />
    </div>
  );
}
