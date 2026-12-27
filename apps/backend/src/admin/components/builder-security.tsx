import { Badge, Button, Container, Drawer, Input, Label, Switch, Text } from "@medusajs/ui";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type { BuilderSettings, Place } from "@technova/clients/builder";
import {
  DOOR_TYPES,
  MAX_DOORS,
  type DoorType,
  type SecurityAnswers,
  type SecurityPurpose,
  type SecurityResult,
  type SecuritySettings,
} from "@technova/clients/builder-security";
import { useLang, type Text as Pair } from "../lib/i18n";
import { apiPost, errorText } from "../lib/sdk";
import { NumberField, Section, VariantPicker, type Picks } from "./builder-fields";
import { BuildResultView, Choice, num, PLACE_LABELS } from "./builder-test";
import { Help } from "./notices";

/**
 * The Security tab of Builder rules (issue 606): the products for each door type and for every
 * door, cable and installation per door, and "Test a build" for a door package. The products are
 * checked on save by their "Part of a door" value.
 */

const DOORS: Record<DoorType, { name: Pair; bracketHelp?: Pair }> = {
  glass: {
    name: { en: "Glass door", bn: "কাচের দরজা" },
    bracketHelp: {
      en: "Only a bracket whose Bracket type is U is accepted.",
      bn: "শুধু সেই ব্র্যাকেট নেওয়া হয়, যার ব্র্যাকেটের ধরন U।",
    },
  },
  wooden: { name: { en: "Wooden door", bn: "কাঠের দরজা" } },
  metal: { name: { en: "Metal door", bn: "মেটালের দরজা" } },
  shutter: { name: { en: "Rolling shutter", bn: "রোলিং শাটার" } },
};

const PARTS: { key: keyof SecuritySettings["accessories"]; name: Pair; help: Pair }[] = [
  {
    key: "exit_button",
    name: { en: "Exit button", bn: "এক্সিট বাটন" },
    help: {
      en: "One per door. Without it, no door package can be ordered online: the customer gets “Ask an engineer”.",
      bn: "প্রতি দরজায় একটি। এটি না থাকলে কোনো দরজার প্যাকেজ অনলাইনে অর্ডার করা যায় না: গ্রাহক “ইঞ্জিনিয়ারকে জিজ্ঞাসা করুন” দেখেন।",
    },
  },
  {
    key: "power_supply",
    name: { en: "Power supply", bn: "পাওয়ার সাপ্লাই" },
    help: {
      en: "One per door. If it is not set, the customer sees a warning but can still order the package.",
      bn: "প্রতি দরজায় একটি। বেছে নেওয়া না থাকলে গ্রাহক সতর্কতা দেখেন, কিন্তু প্যাকেজটি অর্ডার করতে পারেন।",
    },
  },
  {
    key: "backup_battery",
    name: { en: "Backup battery", bn: "ব্যাকআপ ব্যাটারি" },
    help: {
      en: "One per door, added only when the customer asks for backup power.",
      bn: "প্রতি দরজায় একটি, শুধু গ্রাহক ব্যাকআপ পাওয়ার চাইলে যোগ হয়।",
    },
  },
];

/** What the rules always do; not settings. */
const FIXED_RULES: Pair[] = [
  {
    en: "If the customer says that one of the doors is a fire or escape door, the package cannot be ordered online. The customer always gets “Ask an engineer”.",
    bn: "গ্রাহক যদি জানান যে কোনো দরজা দিয়ে আগুন লাগলে বা জরুরি অবস্থায় মানুষ বের হয়, তাহলে প্যাকেজটি অনলাইনে অর্ডার করা যায় না। গ্রাহক সবসময় “ইঞ্জিনিয়ারকে জিজ্ঞাসা করুন” দেখেন।",
  },
  {
    en: "A package cannot be ordered online if its lock stays locked when the power is cut, or if we do not have the maker's information on this. The customer gets “Ask an engineer”.",
    bn: "বিদ্যুৎ চলে গেলেও যে লক লক হয়েই থাকে, বা এ বিষয়ে যে লকের প্রস্তুতকারকের তথ্য আমাদের কাছে নেই, সেই লকের প্যাকেজ অনলাইনে অর্ডার করা যায় না। গ্রাহক “ইঞ্জিনিয়ারকে জিজ্ঞাসা করুন” দেখেন।",
  },
  {
    en: "A door package without an exit button cannot be ordered online. The customer gets “Ask an engineer”.",
    bn: "এক্সিট বাটন ছাড়া দরজার প্যাকেজ অনলাইনে অর্ডার করা যায় না। গ্রাহক “ইঞ্জিনিয়ারকে জিজ্ঞাসা করুন” দেখেন।",
  },
  {
    en: "A door type with no lock chosen here cannot be ordered online. The customer gets “Ask an engineer”.",
    bn: "যে ধরনের দরজার জন্য এখানে লক বেছে নেওয়া নেই, তার প্যাকেজ অনলাইনে অর্ডার করা যায় না। গ্রাহক “ইঞ্জিনিয়ারকে জিজ্ঞাসা করুন” দেখেন।",
  },
  {
    en: "A glass door without a U-bracket cannot be ordered online. The customer gets “Ask an engineer”.",
    bn: "U-ব্র্যাকেট ছাড়া কাচের দরজার প্যাকেজ অনলাইনে অর্ডার করা যায় না। গ্রাহক “ইঞ্জিনিয়ারকে জিজ্ঞাসা করুন” দেখেন।",
  },
  {
    en: "For a door, the terminal is chosen only from products whose data says “Can drive a door lock”",
    bn: "দরজার জন্য টার্মিনাল শুধু সেসব পণ্য থেকে বেছে নেওয়া হয়, যেগুলোর তথ্যে “দরজার লক চালাতে পারে” দেওয়া আছে",
  },
  {
    en: "If a lock is out of stock, the shop takes a request for it and charges nothing for it yet",
    bn: "লক স্টকে না থাকলে দোকান সেটির অনুরোধ নেয়, তখন এর জন্য কোনো টাকা নেওয়া হয় না",
  },
];

export function SecurityRules({
  value,
  byPhone,
  disabled,
  on,
  doorProducts,
  picks,
  onChange,
}: {
  value: SecuritySettings;
  /** Installation is confirmed over the phone: the price per door is not used. */
  byPhone: boolean;
  disabled: boolean;
  /** The shop's `security_builder` switch and whether any product is a door part; undefined = not loaded. */
  on: boolean | undefined;
  doorProducts: boolean | undefined;
  picks: Picks;
  onChange: (value: SecuritySettings) => void;
}) {
  const { t } = useLang();
  const picker = (
    id: string,
    label: Pair,
    help: Pair | undefined,
    chosen: string | null,
    pick: (id: string | null) => void,
  ) => (
    <VariantPicker
      key={id}
      id={id}
      label={label}
      help={help}
      value={chosen}
      name={picks.nameOf(chosen)}
      gone={picks.isGone(chosen)}
      disabled={disabled}
      onPick={(v) => {
        picks.onPicked(v);
        pick(v?.id ?? null);
      }}
    />
  );
  const setDoor = (door: DoorType, part: "lock" | "bracket", id: string | null) =>
    onChange({
      ...value,
      doors: { ...value.doors, [door]: { ...value.doors[door], [part]: id } },
    });
  const orNull = (n: number) => (Number.isNaN(n) ? null : n);
  return (
    <Container className="divide-y p-0">
      {on !== undefined && (
        <div className="px-6 py-4">
          <Badge size="small" color={on ? "green" : "grey"}>
            {on
              ? t({ en: "Security builder: on", bn: "সিকিউরিটি বিল্ডার: চালু" })
              : t({ en: "Security builder: off", bn: "সিকিউরিটি বিল্ডার: বন্ধ" })}
          </Badge>
          {!on && (
            <Help
              en="Customers cannot see the Security builder (door access and attendance) yet. You can set it up here and test it."
              bn="গ্রাহকরা এখনো সিকিউরিটি বিল্ডার (দরজার অ্যাক্সেস ও হাজিরা) দেখতে পান না। এখানে সব ঠিক করে আগেই পরীক্ষা করা যায়।"
            />
          )}
        </div>
      )}
      {doorProducts === false && (
        <div className="px-6 py-4" data-testid="door-products-help">
          <Text size="small" weight="plus">
            {t({
              en: "No product has its “Part of a door” filled in yet",
              bn: "এখনো কোনো পণ্যের “দরজার অংশ” ঘর পূরণ করা হয়নি",
            })}
          </Text>
          <Help
            en="A product can be saved here only when its “Part of a door” is filled in. Open the product, press “Show door fields” under Specifications, and fill them in from the maker's datasheet for that exact model. If the datasheet does not say it, leave the field empty: do not guess."
            bn="কোনো পণ্যের “দরজার অংশ” ঘর পূরণ করা থাকলেই সেটি এখানে সেভ করা যায়। পণ্যটি খুলে স্পেসিফিকেশনের নিচে “দরজার ঘরগুলো দেখান” চাপুন, তারপর ঠিক সেই মডেলের প্রস্তুতকারকের ডেটাশিট দেখে পূরণ করুন। ডেটাশিটে না থাকলে ঘরটি খালি রাখুন: অনুমান করবেন না।"
          />
        </div>
      )}
      <Section
        title={{ en: "Lock and bracket for each door type", bn: "প্রতি ধরনের দরজার লক ও ব্র্যাকেট" }}
        help={{
          en: "If no lock is chosen for a door type, the customer cannot order it online and gets “Ask an engineer”.",
          bn: "কোনো ধরনের দরজার জন্য লক বেছে না নিলে গ্রাহক সেটি অনলাইনে অর্ডার করতে পারেন না, “ইঞ্জিনিয়ারকে জিজ্ঞাসা করুন” দেখেন।",
        }}
      >
        {DOOR_TYPES.map((door) => {
          const { name, bracketHelp } = DOORS[door];
          return (
            <div key={door} className="grid gap-4 md:grid-cols-2">
              {picker(
                `door-${door}-lock`,
                { en: `${name.en}: lock`, bn: `${name.bn}: লক` },
                undefined,
                value.doors[door].lock,
                (id) => setDoor(door, "lock", id),
              )}
              {picker(
                `door-${door}-bracket`,
                { en: `${name.en}: bracket`, bn: `${name.bn}: ব্র্যাকেট` },
                bracketHelp,
                value.doors[door].bracket,
                (id) => setDoor(door, "bracket", id),
              )}
            </div>
          );
        })}
      </Section>
      <Section
        title={{ en: "For every door", bn: "প্রতি দরজার জন্য" }}
        help={{
          en: "Added to each door that gets a lock.",
          bn: "যে দরজায় লক লাগে, তার প্রতিটিতে যোগ হয়।",
        }}
      >
        <div className="grid gap-4 md:grid-cols-2">
          {PARTS.map(({ key, name, help }) =>
            picker(`door-${key}`, name, help, value.accessories[key], (id) =>
              onChange({ ...value, accessories: { ...value.accessories, [key]: id } }),
            ),
          )}
        </div>
      </Section>
      <Section
        title={{ en: "Cable and installation", bn: "ক্যাবল ও ইনস্টলেশন" }}
        help={{
          en: "Leave a field empty when it is not decided yet.",
          bn: "এখনো ঠিক না হলে ঘরটি খালি রাখুন।",
        }}
      >
        <div className="flex flex-wrap gap-3">
          <NumberField
            id="door-cable"
            label={{ en: "Cable per door (m)", bn: "প্রতি দরজায় ক্যাবল (মি.)" }}
            help={{
              en: "The cable is the Cat6 product chosen on the CCTV tab. Empty: no cable in the package, and it says so.",
              bn: "ক্যাবল হলো CCTV ট্যাবে বাছা Cat6 পণ্য। খালি থাকলে প্যাকেজে ক্যাবল থাকে না, আর তা জানানো হয়।",
            }}
            value={value.cable_m_per_door ?? Number.NaN}
            disabled={disabled}
            onChange={(n) => onChange({ ...value, cable_m_per_door: orNull(n) })}
          />
          <NumberField
            id="door-installation"
            label={{ en: "Installation per door (৳)", bn: "প্রতি দরজায় ইনস্টলেশন (৳)" }}
            help={
              byPhone
                ? {
                    en: "Not used now: installation is confirmed over the phone (Installation prices).",
                    bn: "এখন ব্যবহার হয় না: ইনস্টলেশনের দাম ফোনে নিশ্চিত করা হয় (ইনস্টলেশনের দাম)।",
                  }
                : {
                    en: "Empty: the shop confirms the price by phone.",
                    bn: "খালি থাকলে দোকান ফোনে দাম নিশ্চিত করে।",
                  }
            }
            value={value.installation_per_door ?? Number.NaN}
            disabled={disabled}
            onChange={(n) => onChange({ ...value, installation_per_door: orNull(n) })}
          />
        </div>
      </Section>
      <Section
        title={{ en: "Safety rules", bn: "নিরাপত্তার নিয়ম" }}
        help={{
          en: "The builder always keeps these rules. They cannot be switched off or changed here.",
          bn: "বিল্ডার এই নিয়মগুলো সবসময় মেনে চলে। এগুলো এখানে বন্ধ করা বা বদলানো যায় না।",
        }}
      >
        <ul className="flex flex-col gap-y-2">
          {FIXED_RULES.map((rule, i) => (
            <li key={i} className="flex items-center gap-x-2">
              <Badge size="2xsmall" color="grey">
                {t({ en: "Always on", bn: "সবসময় চালু" })}
              </Badge>
              <Text size="small">{t(rule)}</Text>
            </li>
          ))}
        </ul>
      </Section>
    </Container>
  );
}

/** "Test a build" for a door package: the shop's own rules with the settings on the screen. */
export function SecurityTestDrawer({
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
  const [purpose, setPurpose] = useState<SecurityPurpose>("access");
  const [place, setPlace] = useState<Place>("office");
  const [door, setDoor] = useState<DoorType>("wooden");
  const [count, setCount] = useState(1);
  // Not answered yet, as in the shop: the question must never start as "no".
  const [escape, setEscape] = useState<"yes" | "no" | "">("");
  const [backup, setBackup] = useState(false);
  const [install, setInstall] = useState<"install" | "self">("install");
  const withDoors = purpose !== "attendance";
  const run = useMutation({
    mutationFn: () => {
      const common = { place, backup_power: backup, installation: { choice: install } };
      const answers: SecurityAnswers =
        purpose === "attendance"
          ? { purpose, ...common }
          : { purpose, doors: [{ type: door, count }], escape_door: escape === "yes", ...common };
      return apiPost<{ result: SecurityResult }>("/admin/builder/security/run", {
        settings,
        evaluate: { answers },
      });
    },
  });
  const toggle = (id: string, label: Pair, checked: boolean, onCheck: (v: boolean) => void) => (
    <div className="flex items-center gap-x-2">
      <Switch className="shrink-0" id={id} checked={checked} onCheckedChange={onCheck} />
      <Label htmlFor={id} size="small">
        {t(label)}
      </Label>
    </div>
  );
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>
            {t({ en: "Test a door package", bn: "একটি দরজার প্যাকেজ পরীক্ষা করুন" })}
          </Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <Help
            en="Runs the Security builder's own rules, on today's prices and stock, with the settings on this screen (saved or not). Nothing is saved."
            bn="সিকিউরিটি বিল্ডারের নিজের নিয়ম, আজকের দাম ও স্টকে, এই স্ক্রিনের সেটিংসে (সেভ হোক বা না হোক) চালায়। কিছু সেভ হয় না।"
          />
          <div className="grid grid-cols-2 gap-3">
            <Choice
              id="test-purpose"
              label={{ en: "What for", bn: "কী জন্য" }}
              value={purpose}
              onChange={setPurpose}
              items={[
                ["access", { en: "Door access", bn: "দরজার অ্যাক্সেস" }],
                ["access_attendance", { en: "Doors and attendance", bn: "দরজা ও হাজিরা" }],
                ["attendance", { en: "Attendance only", bn: "শুধু হাজিরা" }],
              ]}
            />
            <Choice
              id="test-security-place"
              label={{ en: "Place", bn: "জায়গা" }}
              value={place}
              onChange={setPlace}
              items={Object.entries(PLACE_LABELS) as [Place, Pair][]}
            />
            {withDoors && (
              <>
                <Choice
                  id="test-door"
                  label={{ en: "Door type", bn: "দরজার ধরন" }}
                  value={door}
                  onChange={setDoor}
                  items={DOOR_TYPES.map((d) => [d, DOORS[d].name])}
                />
                <div className="flex flex-col gap-y-1">
                  <Label htmlFor="test-doors" size="small">
                    {t({ en: "Doors", bn: "কয়টি দরজা" })}
                  </Label>
                  <Input
                    id="test-doors"
                    size="small"
                    type="number"
                    min={1}
                    max={MAX_DOORS}
                    value={String(count)}
                    onChange={(e) => setCount(num(e.target.value))}
                  />
                </div>
              </>
            )}
            <Choice
              id="test-security-install"
              label={{ en: "Installation", bn: "ইনস্টলেশন" }}
              value={install}
              onChange={setInstall}
              items={[
                ["install", { en: "Shop installs", bn: "দোকান লাগাবে" }],
                ["self", { en: "Customer installs", bn: "গ্রাহক নিজে লাগাবেন" }],
              ]}
            />
          </div>
          {withDoors && (
            <Choice
              id="test-escape"
              label={{ en: "Fire or escape door", bn: "আগুন লাগলে বা জরুরি অবস্থায় বের হওয়ার দরজা" }}
              value={escape}
              onChange={setEscape}
              items={[
                ["no", { en: "No", bn: "না" }],
                ["yes", { en: "Yes", bn: "হ্যাঁ" }],
              ]}
            />
          )}
          {withDoors &&
            toggle("test-backup", { en: "Backup power", bn: "ব্যাকআপ পাওয়ার" }, backup, setBackup)}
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
              disabled={
                !valid || (withDoors && (count < 1 || count > 99 || !escape)) || run.isPending
              }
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
          {run.data && <BuildResultView result={run.data.result} />}
        </Drawer.Body>
      </Drawer.Content>
    </Drawer>
  );
}
