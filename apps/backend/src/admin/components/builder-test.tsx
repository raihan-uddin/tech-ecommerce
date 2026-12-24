import { Badge, Button, Drawer, Input, Label, Select, Table, Text } from "@medusajs/ui";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type {
  BuilderSettings,
  BuildResult,
  CctvAnswers,
  CheckLevel,
  Place,
} from "@technova/clients/builder";
import type { SecurityResult } from "@technova/clients/builder-security";
import { useLang, type Text as Pair } from "../lib/i18n";
import { formatTaka } from "../lib/money";
import { apiPost, errorText } from "../lib/sdk";
import { Help } from "./notices";
import { ScrollTable } from "./scroll-table";

/**
 * "Test a build" on Builder rules (issue 566, B15): the customer's answers → the real engine on
 * today's catalogue with the rules on the screen (saved or not), as `POST /admin/builder/cctv/run`
 * answers. Shows what the shop's builder would show: lines, installation, totals, checks, swaps.
 */

export const PLACE_LABELS: Record<Place, Pair> = {
  home: { en: "Home", bn: "বাসা" },
  shop: { en: "Shop", bn: "দোকান" },
  office: { en: "Office", bn: "অফিস" },
  factory: { en: "Factory", bn: "কারখানা" },
  warehouse: { en: "Warehouse", bn: "গুদাম" },
  other: { en: "Other", bn: "অন্যান্য" },
};

type TestBody =
  | { settings: BuilderSettings; evaluate: { answers: CctvAnswers } }
  | { settings: BuilderSettings; quick: object[] };

/** Runs the engine on the server with these (unsaved) rules. */
export const runTest = (body: TestBody) =>
  apiPost<{ results: BuildResult[] }>("/admin/builder/cctv/run", body);

const LEVEL_COLOR: Record<CheckLevel, "green" | "orange" | "red"> = {
  ok: "green",
  warn: "orange",
  block: "red",
};

const LEVEL_LABEL: Record<CheckLevel, Pair> = {
  ok: { en: "OK", bn: "ঠিক আছে" },
  warn: { en: "Warning", bn: "সতর্কতা" },
  block: { en: "Blocks checkout", bn: "চেকআউট আটকায়" },
};

const STATUS_LABEL: Record<BuildResult["status"], Pair> = {
  ok: { en: "Complete package", bn: "সম্পূর্ণ প্যাকেজ" },
  blocked: { en: "Blocked by a check", bn: "একটি চেকে আটকে আছে" },
  incomplete: { en: "A part is missing", bn: "একটি যন্ত্রাংশ নেই" },
};

/** The installation line as the shop shows it. */
export function installationText(r: BuildResult | SecurityResult): Pair {
  const i = r.installation;
  if (i.mode === "band" || i.mode === "per_door") {
    return { en: formatTaka(i.amount), bn: formatTaka(i.amount) };
  }
  if (i.mode === "survey") return { en: "Site survey quote", bn: "সাইট সার্ভের পর কোট" };
  if (i.mode === "phone") return { en: "Confirmed over the phone", bn: "ফোনে নিশ্চিত করা হবে" };
  if (i.mode === "self") return { en: "Customer installs", bn: "গ্রাহক নিজে লাগাবেন" };
  return { en: "Not offered", bn: "দেওয়া হয় না" };
}

/** One engine answer: status, lines, what is only asked for, installation, totals, checks, swaps. */
export function BuildResultView({ result }: { result: BuildResult | SecurityResult }) {
  const { t } = useLang();
  const extras = "extras" in result.installation ? result.installation.extras : [];
  const storage = "storage" in result ? result.storage : null;
  const requested = "requested" in result ? result.requested : [];
  const checks = [...result.checks].sort(
    (a, b) => ["block", "warn", "ok"].indexOf(a.level) - ["block", "warn", "ok"].indexOf(b.level),
  );
  return (
    <div className="flex flex-col gap-y-4" data-testid="builder-test-result">
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          size="small"
          color={result.status === "ok" ? "green" : result.status === "blocked" ? "red" : "orange"}
        >
          {t(STATUS_LABEL[result.status])}
        </Badge>
        <Text size="small" weight="plus">
          {t({ en: "Total", bn: "মোট" })}: {formatTaka(result.totals.total)}
        </Text>
      </div>
      {result.lines.length > 0 && (
        <ScrollTable label={{ en: "Parts of the test package", bn: "টেস্ট প্যাকেজের যন্ত্রাংশ" }}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "Part", bn: "যন্ত্রাংশ" })}</Table.HeaderCell>
              <Table.HeaderCell className="text-right">
                {t({ en: "Qty", bn: "পরিমাণ" })}
              </Table.HeaderCell>
              <Table.HeaderCell className="text-right">
                {t({ en: "Price", bn: "দাম" })}
              </Table.HeaderCell>
              <Table.HeaderCell className="text-right">
                {t({ en: "Total", bn: "মোট" })}
              </Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {result.lines.map((l, i) => (
              <Table.Row key={`${l.variant_id}-${i}`}>
                <Table.Cell className="whitespace-normal py-2">
                  <Text size="small">{l.title}</Text>
                  {l.reason && (
                    <Text size="xsmall" className="text-ui-fg-subtle">
                      {t(l.reason)}
                    </Text>
                  )}
                </Table.Cell>
                <Table.Cell className="text-right">{l.quantity}</Table.Cell>
                <Table.Cell className="text-right">{formatTaka(l.unit_price)}</Table.Cell>
                <Table.Cell className="text-right">{formatTaka(l.total)}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </ScrollTable>
      )}
      {requested.length > 0 && (
        <section aria-label={t({ en: "Asked for, not charged", bn: "অনুরোধ, দাম ধরা হয়নি" })}>
          <Text size="small" weight="plus">
            {t({ en: "Asked for, not charged", bn: "অনুরোধ, দাম ধরা হয়নি" })}
          </Text>
          <ul className="list-disc pl-5 text-sm">
            {requested.map((r) => (
              <li key={r.variant_id}>
                {r.quantity} × {r.title}: {t(r.reason)}
              </li>
            ))}
          </ul>
        </section>
      )}
      <dl className="grid grid-cols-2 gap-y-1 text-sm">
        <dt className="text-ui-fg-subtle">{t({ en: "Parts", bn: "যন্ত্রাংশ" })}</dt>
        <dd className="text-right">{formatTaka(result.totals.items)}</dd>
        <dt className="text-ui-fg-subtle">{t({ en: "Installation", bn: "ইনস্টলেশন" })}</dt>
        <dd className="text-right">{t(installationText(result))}</dd>
        {extras.map((x, i) => (
          <div key={i} className="contents">
            <dt className="text-ui-fg-subtle pl-3">{t(x.label)}</dt>
            <dd className="text-right">{formatTaka(x.amount)}</dd>
          </div>
        ))}
        {storage && (
          <>
            <dt className="text-ui-fg-subtle">
              {t({ en: "Recording (estimate)", bn: "রেকর্ডিং (আনুমানিক)" })}
            </dt>
            <dd className="text-right">
              {storage.days_continuous === null
                ? "—"
                : t({
                    en: `${storage.days_continuous} days 24/7, ${storage.days_motion} on motion`,
                    bn: `24/7 ${storage.days_continuous} দিন, মোশনে ${storage.days_motion} দিন`,
                  })}
            </dd>
          </>
        )}
      </dl>
      {result.swaps.length > 0 && (
        <section aria-label={t({ en: "Parts swapped", bn: "বদলানো যন্ত্রাংশ" })}>
          <Text size="small" weight="plus">
            {t({ en: "Parts swapped", bn: "বদলানো যন্ত্রাংশ" })}
          </Text>
          <ul className="list-disc pl-5 text-sm">
            {result.swaps.map((s, i) => (
              <li key={i}>
                {s.from ? `${s.from.title} → ` : ""}
                {s.to.title}: {t(s.reason)}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label={t({ en: "Checks", bn: "চেক" })}>
        <Text size="small" weight="plus">
          {t({ en: "Checks", bn: "চেক" })}
        </Text>
        <ul className="flex flex-col gap-y-1">
          {checks.map((c, i) => (
            <li key={`${c.id}-${i}`} className="flex items-start gap-x-2 text-sm">
              <Badge size="2xsmall" color={LEVEL_COLOR[c.level]}>
                {t(LEVEL_LABEL[c.level])}
              </Badge>
              <span>{t(c.message)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** A labelled choice in a "Test a build" drawer. */
export function Choice<V extends string>({
  id,
  label,
  value,
  onChange,
  items,
}: {
  id: string;
  label: Pair;
  /** "" = not answered yet. */
  value: V | "";
  onChange: (v: V) => void;
  items: [V, Pair][];
}) {
  const { t } = useLang();
  return (
    <div className="flex flex-col gap-y-1">
      <Label htmlFor={id} size="small">
        {t(label)}
      </Label>
      <Select size="small" value={value} onValueChange={(v) => onChange(v as V)}>
        <Select.Trigger id={id}>
          <Select.Value placeholder={t({ en: "Choose", bn: "বেছে নিন" })} />
        </Select.Trigger>
        <Select.Content>
          {items.map(([v, l]) => (
            <Select.Item key={v} value={v}>
              {t(l)}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
    </div>
  );
}

export const num = (v: string) => (v.trim() === "" ? 0 : Math.max(0, Math.floor(Number(v)) || 0));

/** The drawer: a few answers, Run, then the engine's answer. */
export function TestBuildDrawer({
  open,
  onOpenChange,
  settings,
  valid,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: BuilderSettings;
  /** The rules on the screen pass the shared schema (otherwise the server refuses them). */
  valid: boolean;
}) {
  const { t } = useLang();
  const [place, setPlace] = useState<Place>("home");
  const [indoor, setIndoor] = useState(2);
  const [outdoor, setOutdoor] = useState(2);
  const [system, setSystem] = useState<"auto" | "analog" | "ip" | "hybrid">("auto");
  const [recording, setRecording] = useState<"continuous" | "motion">("continuous");
  const [install, setInstall] = useState<"install" | "self">("install");
  const run = useMutation({
    mutationFn: () =>
      runTest({
        settings,
        evaluate: {
          answers: {
            place,
            cameras: { indoor, outdoor },
            ...(system === "auto" ? {} : { system }),
            recording,
            installation: { choice: install },
          },
        },
      }),
  });
  const result = run.data?.results[0];
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>{t({ en: "Test a build", bn: "একটি বিল্ড পরীক্ষা করুন" })}</Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <Help
            en="Runs the same engine as the shop's builder, on today's prices and stock, with the rules on this screen (saved or not). Nothing is saved."
            bn="দোকানের বিল্ডারের একই ইঞ্জিন, আজকের দাম ও স্টকে, এই স্ক্রিনের নিয়মে (সেভ হোক বা না হোক) চালায়। কিছু সেভ হয় না।"
          />
          <div className="grid grid-cols-2 gap-3">
            <Choice
              id="test-place"
              label={{ en: "Place", bn: "জায়গা" }}
              value={place}
              onChange={setPlace}
              items={Object.entries(PLACE_LABELS) as [Place, Pair][]}
            />
            <Choice
              id="test-system"
              label={{ en: "Camera system", bn: "ক্যামেরা সিস্টেম" }}
              value={system}
              onChange={setSystem}
              items={[
                ["auto", { en: "Builder decides", bn: "বিল্ডার ঠিক করবে" }],
                ["analog", { en: "HD analog", bn: "HD অ্যানালগ" }],
                ["ip", { en: "IP", bn: "IP" }],
                ["hybrid", { en: "Both (hybrid)", bn: "দুটোই (হাইব্রিড)" }],
              ]}
            />
            <div className="flex flex-col gap-y-1">
              <Label htmlFor="test-indoor" size="small">
                {t({ en: "Indoor cameras", bn: "ভেতরের ক্যামেরা" })}
              </Label>
              <Input
                id="test-indoor"
                size="small"
                type="number"
                min={0}
                max={64}
                value={String(indoor)}
                onChange={(e) => setIndoor(num(e.target.value))}
              />
            </div>
            <div className="flex flex-col gap-y-1">
              <Label htmlFor="test-outdoor" size="small">
                {t({ en: "Outdoor cameras", bn: "বাইরের ক্যামেরা" })}
              </Label>
              <Input
                id="test-outdoor"
                size="small"
                type="number"
                min={0}
                max={64}
                value={String(outdoor)}
                onChange={(e) => setOutdoor(num(e.target.value))}
              />
            </div>
            <Choice
              id="test-recording"
              label={{ en: "Recording", bn: "রেকর্ডিং" }}
              value={recording}
              onChange={setRecording}
              items={[
                ["continuous", { en: "24/7", bn: "24/7" }],
                ["motion", { en: "On motion", bn: "মোশনে" }],
              ]}
            />
            <Choice
              id="test-install"
              label={{ en: "Installation", bn: "ইনস্টলেশন" }}
              value={install}
              onChange={setInstall}
              items={[
                ["install", { en: "Shop installs", bn: "দোকান লাগাবে" }],
                ["self", { en: "Customer installs", bn: "গ্রাহক নিজে লাগাবেন" }],
              ]}
            />
          </div>
          {!valid && (
            <Text size="small" className="text-ui-fg-error" role="alert">
              {t({
                en: "Fix the rules marked on the screen first.",
                bn: "আগে স্ক্রিনে চিহ্নিত নিয়মগুলো ঠিক করুন।",
              })}
            </Text>
          )}
          <div>
            <Button
              size="small"
              type="button"
              disabled={!valid || indoor + outdoor < 1 || indoor + outdoor > 64 || run.isPending}
              isLoading={run.isPending}
              onClick={() => run.mutate()}
            >
              {t({ en: "Run the builder", bn: "বিল্ডার চালান" })}
            </Button>
          </div>
          {run.isError && (
            <Text size="small" className="text-ui-fg-error" role="alert">
              {t(errorText(run.error))}
            </Text>
          )}
          {result && <BuildResultView result={result} />}
        </Drawer.Body>
      </Drawer.Content>
    </Drawer>
  );
}
