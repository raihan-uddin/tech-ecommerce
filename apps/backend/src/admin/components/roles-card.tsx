import { EllipsisHorizontal } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  Drawer,
  DropdownMenu,
  IconButton,
  Input,
  Label,
  Switch,
  Table,
  Text,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLang, type Text as Words } from "../lib/i18n";
import { apiDelete, apiPost, errorText } from "../lib/sdk";
import {
  canCant,
  canDuplicate,
  DENIED_CUSTOM_KEYS,
  keyLabel,
  missingNeeds,
  needsLocation,
  PERMISSION_GROUPS,
  switchKey,
  type RoleInfo,
  type StaffRow,
} from "../lib/staff";
import { Help, PageHeader } from "./notices";
import { ScrollTable } from "./scroll-table";

// The roles list of Settings → Roles & staff (#287), Owner only: what each role may do, copies of
// a role with their own permissions, and putting a default role back. The server checks it all.

const CANCEL: Words = { en: "Cancel", bn: "বাতিল" };

function useRoleChange<T, R>(change: (input: T) => Promise<R>, done: (result: R) => void) {
  const { t } = useLang();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["roles"] });
      done(result);
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
}

function DuplicateDrawer({ role, onClose }: { role: RoleInfo; onClose: () => void }) {
  const { lang, t } = useLang();
  const [en, setEn] = useState(`${role.name.en} (copy)`);
  const [bn, setBn] = useState(`${role.name.bn} (কপি)`);
  const save = useRoleChange(
    () =>
      apiPost<{ left_out: string[] }>(`/admin/roles/${role.key}/duplicate`, { name: { en, bn } }),
    ({ left_out }) => {
      toast.success(t({ en: "Role duplicated", bn: "রোলের কপি তৈরি হয়েছে" }), {
        ...(left_out.length && {
          description: `${t({ en: "Not copied, because only default roles can have this", bn: "কপি হয়নি, কারণ এগুলো শুধু ডিফল্ট রোলে থাকতে পারে" })}: ${left_out
            .map((k) => keyLabel(k, lang))
            .join(", ")}`,
        }),
      });
      onClose();
    },
  );
  return (
    <Drawer open onOpenChange={(open) => !open && onClose()}>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>
            {t({ en: "Duplicate role", bn: "রোল ডুপ্লিকেট করুন" })}: {t(role.name)}
          </Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <Help
            en="The copy starts with the same permissions, except those that only default roles can have. Nobody has the new role until you give it to someone: first check what it may do."
            bn="কপিতে শুরুতে একই অনুমতি থাকে, শুধু যেগুলো কেবল ডিফল্ট রোলে থাকতে পারে সেগুলো বাদে। আপনি কাউকে না দেওয়া পর্যন্ত নতুন রোলটি কারও থাকে না: আগে দেখে নিন এতে কী কী করা যাবে।"
          />
          {needsLocation(role) && (
            <Help
              en="Each person with this copy also needs a showroom or warehouse, as with the original role."
              bn="মূল রোলের মতো এই কপির প্রত্যেকের জন্যও একটি শোরুম বা গুদাম বেছে দিতে হবে।"
            />
          )}
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="role-name-en">{t({ en: "Name in English", bn: "ইংরেজিতে নাম" })}</Label>
            <Input
              id="role-name-en"
              maxLength={60}
              value={en}
              onChange={(e) => setEn(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="role-name-bn">{t({ en: "Name in Bangla", bn: "বাংলায় নাম" })}</Label>
            <Input
              id="role-name-bn"
              lang="bn"
              maxLength={60}
              value={bn}
              onChange={(e) => setBn(e.target.value)}
            />
          </div>
        </Drawer.Body>
        <Drawer.Footer>
          <Drawer.Close asChild>
            <Button variant="secondary">{t(CANCEL)}</Button>
          </Drawer.Close>
          <Button
            disabled={!en.trim() || !bn.trim()}
            isLoading={save.isPending}
            onClick={() => save.mutate(undefined)}
          >
            {t({ en: "Duplicate", bn: "ডুপ্লিকেট করুন" })}
          </Button>
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}

function PermissionsDrawer({ role, onClose }: { role: RoleInfo; onClose: () => void }) {
  const { lang, t } = useLang();
  // Shown switched on and named, never saved without the Owner (the server refuses the old list).
  const [added] = useState(() => (role.is_default ? [] : missingNeeds(role.permissions)));
  const [keys, setKeys] = useState([...role.permissions, ...added]);
  const save = useRoleChange(
    () => apiPost(`/admin/roles/${role.key}/permissions`, { permissions: keys }),
    () => {
      toast.success(t({ en: "Permissions saved", bn: "অনুমতি সেভ হয়েছে" }));
      onClose();
    },
  );
  const { can } = canCant(role, lang);
  return (
    <Drawer open onOpenChange={(open) => !open && onClose()}>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>
            {t({ en: "Permissions", bn: "অনুমতি" })}: {t(role.name)}
          </Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          {role.is_default ? (
            <>
              {canDuplicate(role) ? (
                <Help
                  en="A default role cannot be changed. Duplicate it and change the copy."
                  bn="ডিফল্ট রোল বদলানো যায় না। রোলটি ডুপ্লিকেট করে কপিটি বদলান।"
                />
              ) : (
                <Help
                  en="This role cannot be changed or duplicated."
                  bn="এই রোলটি বদলানো বা ডুপ্লিকেট করা যায় না।"
                />
              )}
              <ul className="list-disc pl-5">
                {can.map((label) => (
                  <li key={label}>
                    <Text size="small">{label}</Text>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <Help
                en="When you save, the changes count at once for everyone with this role. Some permissions also switch on the “View” permission they need. If you switch that one off, they go off too."
                bn="সেভ করলে এই রোলের সবার জন্য পরিবর্তনগুলো সাথে সাথে কার্যকর হয়। কিছু অনুমতি চালু করলে তার জন্য দরকারি দেখার অনুমতিও চালু হয়। দেখার অনুমতিটি বন্ধ করলে সেগুলোও বন্ধ হয়।"
              />
              {added.length > 0 && (
                <Help
                  en={`Switched on here, but not saved yet: ${added.map((k) => keyLabel(k, "en")).join(", ")}. This role needs it for what it may already do. Press “Save” to keep it.`}
                  bn={`এখানে চালু করা হয়েছে, কিন্তু এখনো সেভ হয়নি: ${added.map((k) => keyLabel(k, "bn")).join(", ")}। এই রোলে যা যা করা যায়, তার জন্য এটি লাগে। রাখতে “সেভ করুন” চাপুন।`}
                />
              )}
              <div className="flex flex-col divide-y">
                {PERMISSION_GROUPS.map((group) => (
                  <div key={group[0]} className="flex flex-col gap-y-3 py-3">
                    {group.map((key) => (
                      <div key={key} className="flex items-center justify-between gap-x-4">
                        <Label size="small" htmlFor={`perm-${key}`}>
                          {keyLabel(key, lang)}
                        </Label>
                        <Switch
                          id={`perm-${key}`}
                          checked={keys.includes(key)}
                          onCheckedChange={(on) => setKeys((now) => switchKey(now, key, on))}
                        />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              <Text size="small" className="text-ui-fg-subtle">
                {t({
                  en: "Never possible in a role made by the shop",
                  bn: "দোকানের তৈরি রোলে কখনো দেওয়া যায় না",
                })}
                : {DENIED_CUSTOM_KEYS.map((k) => keyLabel(k, lang)).join(", ")}
              </Text>
            </>
          )}
        </Drawer.Body>
        <Drawer.Footer>
          <Drawer.Close asChild>
            <Button variant="secondary">
              {role.is_default ? t({ en: "Close", bn: "বন্ধ করুন" }) : t(CANCEL)}
            </Button>
          </Drawer.Close>
          {!role.is_default && (
            <Button isLoading={save.isPending} onClick={() => save.mutate(undefined)}>
              {t({ en: "Save", bn: "সেভ করুন" })}
            </Button>
          )}
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}

function RoleRow({ role, people }: { role: RoleInfo; people: number }) {
  const { t } = useLang();
  const prompt = usePrompt();
  const [open, setOpen] = useState<"permissions" | "duplicate" | null>(null);
  const reset = useRoleChange(
    () => apiPost(`/admin/roles/${role.key}/reset`, {}),
    () => toast.success(t({ en: "Role is back to its default", bn: "রোলটি ডিফল্টে ফিরেছে" })),
  );
  const remove = useRoleChange(
    () => apiDelete(`/admin/roles/${role.key}`),
    () => toast.success(t({ en: "Role deleted", bn: "রোল মুছে ফেলা হয়েছে" })),
  );
  const mfa = useRoleChange(
    (required: boolean) => apiPost(`/admin/roles/${role.key}/mfa`, { required }),
    () => toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" })),
  );

  async function confirm(title: Words, description: Words, confirmText: Words, go: () => void) {
    const ok = await prompt({
      title: t(title),
      description: t(description),
      confirmText: t(confirmText),
      cancelText: t(CANCEL),
    });
    if (ok) go();
  }

  function askMfa(required: boolean) {
    if (required) {
      return confirm(
        {
          en: `Require two-factor authentication for ${role.name.en}?`,
          bn: `${role.name.bn} রোলের জন্য টু-ফ্যাক্টর বাধ্যতামূলক করবেন?`,
        },
        {
          en: `People with this role: ${people}. Tell them first. At their next click, everyone who has not set it up yet is taken to their profile to do it with an app on their phone. Work they have not saved may be lost. Then they sign in once more with a code.`,
          bn: `এই রোলে আছেন: ${people} জন। আগে তাঁদের জানিয়ে দিন। যাঁরা এখনো সেটআপ করেননি, পরের ক্লিকেই তাঁদের প্রোফাইল পেজে নেওয়া হবে, সেখানে ফোনের একটি অ্যাপ দিয়ে সেটআপ করতে হবে। সেভ না করা কাজ হারিয়ে যেতে পারে। এরপর কোড দিয়ে আরেকবার লগইন করতে হবে।`,
        },
        { en: "Switch on", bn: "চালু করুন" },
        () => mfa.mutate(true),
      );
    }
    return confirm(
      {
        en: `Stop requiring two-factor authentication for ${role.name.en}?`,
        bn: `${role.name.bn} রোলের জন্য টু-ফ্যাক্টর আর বাধ্যতামূলক রাখবেন না?`,
      },
      {
        en: "People who have set it up keep it and still need a code to sign in. Others no longer have to set it up.",
        bn: "যাঁরা সেটআপ করেছেন, তাঁদের টু-ফ্যাক্টর চালুই থাকবে এবং লগইনে কোড লাগবে। অন্যদের আর সেটআপ করতে হবে না।",
      },
      { en: "Switch off", bn: "বন্ধ করুন" },
      () => mfa.mutate(false),
    );
  }

  return (
    <Table.Row>
      <Table.Cell>
        <div className="flex flex-col py-2">
          <Text size="small" weight="plus">
            {t(role.name)}
          </Text>
          <Text size="xsmall" className="text-ui-fg-subtle whitespace-normal">
            {t(role.description)}
          </Text>
        </div>
      </Table.Cell>
      <Table.Cell>
        <Badge color={role.is_default ? "grey" : "blue"} size="2xsmall">
          {role.is_default
            ? t({ en: "Default", bn: "ডিফল্ট" })
            : t({ en: "Made by the shop", bn: "দোকানের তৈরি" })}
        </Badge>
      </Table.Cell>
      <Table.Cell>{people}</Table.Cell>
      <Table.Cell>
        <Switch
          checked={role.mfa_required}
          disabled={mfa.isPending}
          onCheckedChange={askMfa}
          aria-label={t({
            en: `Two-factor required for ${role.name.en}`,
            bn: `${role.name.bn} রোলের জন্য টু-ফ্যাক্টর বাধ্যতামূলক`,
          })}
        />
      </Table.Cell>
      <Table.Cell className="text-right">
        <DropdownMenu>
          <DropdownMenu.Trigger asChild>
            <IconButton
              size="small"
              variant="transparent"
              aria-label={`${t({ en: "Actions", bn: "অপশন" })}: ${t(role.name)}`}
            >
              <EllipsisHorizontal />
            </IconButton>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content>
            <DropdownMenu.Item onClick={() => setOpen("permissions")}>
              {role.is_default
                ? t({ en: "Show permissions", bn: "অনুমতি দেখুন" })
                : t({ en: "Change permissions", bn: "অনুমতি বদলান" })}
            </DropdownMenu.Item>
            {canDuplicate(role) && (
              <DropdownMenu.Item onClick={() => setOpen("duplicate")}>
                {t({ en: "Duplicate", bn: "ডুপ্লিকেট করুন" })}
              </DropdownMenu.Item>
            )}
            {role.is_default ? (
              <DropdownMenu.Item
                onClick={() =>
                  confirm(
                    {
                      en: `Reset ${role.name.en} to default?`,
                      bn: `${role.name.bn} রোলটি ডিফল্টে ফিরিয়ে নেবেন?`,
                    },
                    {
                      en: "The role gets its default name and permissions again. This counts at once for everyone with this role.",
                      bn: "রোলটি আবার ডিফল্ট নাম ও অনুমতি ফিরে পাবে। এই রোলের সবার জন্য এটি সাথে সাথে কার্যকর হবে।",
                    },
                    { en: "Reset", bn: "ডিফল্টে ফিরিয়ে নিন" },
                    () => reset.mutate(undefined),
                  )
                }
              >
                {t({ en: "Reset to default", bn: "ডিফল্টে ফিরিয়ে নিন" })}
              </DropdownMenu.Item>
            ) : (
              <DropdownMenu.Item
                disabled={people > 0}
                onClick={() =>
                  confirm(
                    { en: `Delete ${role.name.en}?`, bn: `${role.name.bn} রোলটি মুছে ফেলবেন?` },
                    {
                      en: "This cannot be undone.",
                      bn: "এটি আর ফেরানো যাবে না।",
                    },
                    { en: "Delete", bn: "মুছে ফেলুন" },
                    () => remove.mutate(undefined),
                  )
                }
              >
                {people > 0
                  ? t({
                      en: "Delete (give its people another role first)",
                      bn: "মুছে ফেলুন (আগে এই রোলের সবাইকে অন্য রোল দিন)",
                    })
                  : t({ en: "Delete", bn: "মুছে ফেলুন" })}
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu>
        {open === "permissions" && <PermissionsDrawer role={role} onClose={() => setOpen(null)} />}
        {open === "duplicate" && <DuplicateDrawer role={role} onClose={() => setOpen(null)} />}
      </Table.Cell>
    </Table.Row>
  );
}

export function RolesCard({ roles, staff }: { roles: RoleInfo[]; staff: StaffRow[] }) {
  const { t } = useLang();
  const title: Words = { en: "Roles", bn: "রোল" };
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={title}
        help={{
          en: "What each role may do. To make a new role, duplicate one and change the copy.",
          bn: "কোন রোলে কী করা যায়। নতুন রোল তৈরি করতে একটি রোল ডুপ্লিকেট করে কপিটি বদলান।",
        }}
        langSwitch={false}
        level="h2"
      />
      <ScrollTable label={title}>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>{t({ en: "Role", bn: "রোল" })}</Table.HeaderCell>
            <Table.HeaderCell>{t({ en: "Type", bn: "ধরন" })}</Table.HeaderCell>
            <Table.HeaderCell>{t({ en: "People", bn: "কতজন" })}</Table.HeaderCell>
            <Table.HeaderCell>
              {t({ en: "Two-factor required", bn: "টু-ফ্যাক্টর বাধ্যতামূলক" })}
            </Table.HeaderCell>
            <Table.HeaderCell />
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {roles.map((role) => (
            <RoleRow
              key={role.key}
              role={role}
              people={staff.filter((s) => s.role === role.key).length}
            />
          ))}
        </Table.Body>
      </ScrollTable>
    </Container>
  );
}
