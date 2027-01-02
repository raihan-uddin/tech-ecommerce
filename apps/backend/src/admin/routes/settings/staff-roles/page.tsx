import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Users } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  Drawer,
  DropdownMenu,
  IconButton,
  Input,
  Label,
  Select,
  Switch,
  Table,
  Text,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { EllipsisHorizontal } from "@medusajs/icons";
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { ApiPending, Help, NoAccess, PageHeader } from "../../../components/notices";
import { RolesCard } from "../../../components/roles-card";
import { SupportCell } from "../../../components/support-access";
import { ScrollTable } from "../../../components/scroll-table";
import { shortDay } from "../../../lib/dates";
import { useLang, type Text as Words } from "../../../lib/i18n";
import { oneClick } from "../../../lib/one-click";
import { hasAll, usePermissions } from "../../../lib/permissions";
import { apiDelete, apiGet, apiPost, errorText, isApiMissing } from "../../../lib/sdk";
import {
  assignableRoles,
  canCant,
  DEVELOPER_ROLE,
  displayName,
  inviteRoles,
  needsLocation,
  rowActions,
  type LocationOption,
  type RoleInfo,
  type StaffRow,
} from "../../../lib/staff";

type Invite = {
  id: string;
  email: string;
  accepted: boolean;
  expires_at: string;
};

/** Staff with role and on/off state; falls back to core users while GET /admin/staff is pending. */
async function loadStaff(): Promise<{ staff: StaffRow[]; pending: boolean }> {
  try {
    const { staff } = await apiGet<{ staff: StaffRow[] }>("/admin/staff");
    return { staff, pending: false };
  } catch (err) {
    if (!isApiMissing(err)) throw err;
    const { users } = await apiGet<{ users: StaffRow[] }>("/admin/users", { limit: 200 });
    return { staff: users.map((u) => ({ ...u, role: null, disabled: undefined })), pending: true };
  }
}

/** Invite with a role (and location for location-scoped roles, #752); falls back to core invite
 * only if the custom route is missing. */
async function sendInvite(email: string, role: string, locationId?: string) {
  try {
    return await apiPost("/admin/staff/invites", {
      email,
      role,
      ...(locationId ? { location_id: locationId } : {}),
    });
  } catch (err) {
    if (!isApiMissing(err)) throw err;
    return apiPost("/admin/invites", { email, metadata: { role } });
  }
}

/** The role of each waiting invite, whether an invite goes out by email now, and `link_ids`: the
 * invites whose link this person may copy. */
const invitesInfo = queryOptions({
  queryKey: ["invites", "roles"],
  queryFn: () =>
    apiGet<{ roles: Record<string, string>; email_ready: boolean; link_ids: string[] }>(
      "/admin/staff/invites",
    ),
});

const NO_EMAIL: Words = {
  en: "No email was sent. Copy the link under “Waiting invites” and send it yourself. Email isn't set up or is switched off.",
  bn: "ইমেইল যায়নি। “অপেক্ষায় থাকা আমন্ত্রণ” অংশ থেকে লিংক কপি করে নিজে পাঠান। ইমেইল সেট করা নেই বা বন্ধ আছে।",
};

const NO_EMAIL_ASK: Words = {
  en: "No email was sent: email isn't set up or is switched off. Only the Owner can copy the link of this invite.",
  bn: "ইমেইল যায়নি: ইমেইল সেট করা নেই বা বন্ধ আছে। এই আমন্ত্রণের লিংক শুধু মালিক কপি করতে পারবেন।",
};

/** Asks the server after an invite was sent: did it go out by email? No answer: `sent`.
 * `mayCopy`: whether this person has a "Copy link" for it. */
async function toastSent(
  qc: QueryClient,
  t: (words: Words) => string,
  sent: Words,
  mayCopy: (linkIds: string[]) => boolean = () => true,
) {
  const info = await qc.fetchQuery({ ...invitesInfo, staleTime: 0 }).catch(() => null);
  // At the top: in the usual corner it lies over the "Copy link" it speaks of.
  if (info?.email_ready === false)
    toast.warning(t(mayCopy(info.link_ids) ? NO_EMAIL : NO_EMAIL_ASK), {
      duration: 15_000,
      position: "top-center",
    });
  else toast.success(t(sent));
}

function RolePreview({ role }: { role: RoleInfo }) {
  const { lang, t } = useLang();
  const { can, cannot } = canCant(role, lang);
  return (
    <div lang={lang} className="flex flex-col gap-y-3">
      <Help {...role.description} />
      <div>
        <Text size="small" weight="plus">
          {t({ en: "Can", bn: "পারবেন" })}
        </Text>
        <ul className="list-disc pl-5">
          {can.map((s) => (
            <li key={s}>
              <Text size="small">{s}</Text>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <Text size="small" weight="plus">
          {t({ en: "Can’t", bn: "পারবেন না" })}
        </Text>
        <ul className="list-disc pl-5">
          {cannot.map((s) => (
            <li key={s}>
              <Text size="small" className="text-ui-fg-subtle">
                {s}
              </Text>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function RoleSelect(props: { roles: RoleInfo[]; value: string; onChange: (v: string) => void }) {
  const { t } = useLang();
  return (
    <Select value={props.value} onValueChange={props.onChange}>
      <Select.Trigger>
        <Select.Value placeholder={t({ en: "Pick a role", bn: "রোল বেছে নিন" })} />
      </Select.Trigger>
      <Select.Content>
        {props.roles.map((r) => (
          <Select.Item key={r.key} value={r.key}>
            {t(r.name)}
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
}

const ALL_LOCATIONS = "all";

/** Showroom / warehouse picker for the roles that are scoped to one (#752). */
function LocationSelect(props: {
  locations: LocationOption[];
  value: string;
  onChange: (id: string) => void;
  /** The Owner may leave a role change without a location: "all locations" (value "all"). */
  allowAll?: boolean;
}) {
  const { t } = useLang();
  return (
    <div className="flex flex-col gap-y-1">
      <Label>{t({ en: "Location (showroom / warehouse)", bn: "অবস্থান (শোরুম / গুদাম)" })}</Label>
      {props.locations.length > 0 || props.allowAll ? (
        <Select value={props.value} onValueChange={props.onChange}>
          <Select.Trigger>
            <Select.Value
              placeholder={t({
                en: "Pick a showroom or warehouse",
                bn: "শোরুম বা গুদাম বেছে নিন",
              })}
            />
          </Select.Trigger>
          <Select.Content>
            {props.allowAll && (
              <Select.Item value={ALL_LOCATIONS}>
                {t({ en: "All locations", bn: "সব অবস্থান" })}
              </Select.Item>
            )}
            {props.locations.map((loc) => (
              <Select.Item key={loc.id} value={loc.id}>
                {loc.name}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      ) : (
        <Help
          en="Add a showroom or warehouse under Settings → Locations before giving this role."
          bn="এই রোল দেওয়ার আগে সেটিংস → লোকেশন থেকে একটি শোরুম বা গুদাম যোগ করুন।"
        />
      )}
    </div>
  );
}

function InviteDrawer({ roles, locations }: { roles: RoleInfo[]; locations: LocationOption[] }) {
  const { t } = useLang();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [roleKey, setRoleKey] = useState("");
  const [locationId, setLocationId] = useState("");
  const role = roles.find((r) => r.key === roleKey);
  const requiresLocation = needsLocation(role);
  const onRoleChange = (next: string) => {
    setRoleKey(next);
    if (!needsLocation(roles.find((r) => r.key === next))) setLocationId("");
  };
  const invite = useMutation({
    mutationFn: () => sendInvite(email.trim(), roleKey, requiresLocation ? locationId : undefined),
    onSuccess: () => {
      void toastSent(qc, t, {
        en: `Invite sent to ${email}`,
        bn: `${email}-এ আমন্ত্রণ পাঠানো হয়েছে`,
      });
      qc.invalidateQueries({ queryKey: ["invites"] });
      setOpen(false);
      setEmail("");
      setRoleKey("");
      setLocationId("");
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <Drawer.Trigger asChild>
        <Button size="small">{t({ en: "Invite staff", bn: "স্টাফ আমন্ত্রণ করুন" })}</Button>
      </Drawer.Trigger>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>{t({ en: "Invite staff", bn: "স্টাফ আমন্ত্রণ" })}</Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="invite-email">{t({ en: "Email", bn: "ইমেইল" })}</Label>
            <Input
              id="invite-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label>{t({ en: "Role", bn: "রোল" })}</Label>
            <RoleSelect roles={roles} value={roleKey} onChange={onRoleChange} />
          </div>
          {requiresLocation && (
            <LocationSelect locations={locations} value={locationId} onChange={setLocationId} />
          )}
          {role && <RolePreview role={role} />}
        </Drawer.Body>
        <Drawer.Footer>
          <Drawer.Close asChild>
            <Button variant="secondary">{t({ en: "Cancel", bn: "বাতিল" })}</Button>
          </Drawer.Close>
          <Button
            disabled={!email.includes("@") || !role || (requiresLocation && !locationId)}
            isLoading={invite.isPending}
            onClick={() => invite.mutate()}
          >
            {t({ en: "Send invite", bn: "আমন্ত্রণ পাঠান" })}
          </Button>
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}

function ChangeRoleDrawer(props: {
  row: StaffRow;
  roles: RoleInfo[];
  locations: LocationOption[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { t } = useLang();
  const qc = useQueryClient();
  const [roleKey, setRoleKey] = useState(props.row.role ?? "");
  const [locationId, setLocationId] = useState(props.row.location_id ?? "");
  const role = props.roles.find((r) => r.key === roleKey);
  const requiresLocation = needsLocation(role);
  const { can } = usePermissions();
  const save = useMutation({
    mutationFn: () =>
      apiPost(`/admin/users/${props.row.id}/role`, {
        role: roleKey,
        // "All locations" is sent as null: the Owner leaves a Sales / Warehouse role unscoped.
        ...(requiresLocation && locationId
          ? { location_id: locationId === ALL_LOCATIONS ? null : locationId }
          : {}),
      }),
    onSuccess: () => {
      toast.success(t({ en: "Role changed", bn: "রোল বদলানো হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["staff"] });
      props.onOpenChange(false);
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  return (
    <Drawer open={props.open} onOpenChange={props.onOpenChange}>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>
            {t({ en: "Change role", bn: "রোল বদলান" })}: {displayName(props.row)}
          </Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          {roleKey === DEVELOPER_ROLE && (
            <Help
              en="Developer accounts are off. They work only while you give them support access, for a set time."
              bn="ডেভেলপার অ্যাকাউন্ট বন্ধ থাকে। আপনি নির্দিষ্ট সময়ের জন্য সাপোর্ট অ্যাক্সেস দিলেই শুধু কাজ করে।"
            />
          )}
          <RoleSelect roles={props.roles} value={roleKey} onChange={setRoleKey} />
          {requiresLocation && (
            <LocationSelect
              locations={props.locations}
              value={locationId}
              onChange={setLocationId}
              allowAll={can("staff.manage")}
            />
          )}
          {role && <RolePreview role={role} />}
        </Drawer.Body>
        <Drawer.Footer>
          <Drawer.Close asChild>
            <Button variant="secondary">{t({ en: "Cancel", bn: "বাতিল" })}</Button>
          </Drawer.Close>
          <Button
            disabled={!role || (requiresLocation && !locationId)}
            isLoading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t({ en: "Save", bn: "সেভ করুন" })}
          </Button>
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}

function StaffTableRow(props: {
  row: StaffRow;
  staff: StaffRow[];
  roles: RoleInfo[];
  assignable: RoleInfo[];
  locations: LocationOption[];
  pending: boolean;
  showMfa: boolean;
}) {
  const { row } = props;
  const { t } = useLang();
  const { me } = usePermissions();
  const { data: current } = useQuery({
    queryKey: ["users-me"],
    queryFn: () => apiGet<{ user: { id: string } }>("/admin/users/me"),
  });
  const qc = useQueryClient();
  const prompt = usePrompt();
  const [editing, setEditing] = useState(false);
  // The sign-in log links to one person's row.
  const linked = useLocation().hash === `#${row.id}`;
  const line = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (linked) line.current?.scrollIntoView({ block: "center" });
  }, [linked]);
  const actions = rowActions(row, props.staff, me, current?.user.id);
  const role = props.roles.find((r) => r.key === row.role);
  const location = row.location_id
    ? (props.locations.find((l) => l.id === row.location_id)?.name ?? row.location_id)
    : null;

  const toggle = useMutation({
    mutationFn: (on: boolean) => apiPost(`/admin/users/${row.id}/${on ? "enable" : "disable"}`, {}),
    onSuccess: (_d, on) => {
      toast.success(
        on
          ? t({ en: "Account switched on", bn: "অ্যাকাউন্ট চালু হয়েছে" })
          : t({ en: "Account switched off", bn: "অ্যাকাউন্ট বন্ধ হয়েছে" }),
      );
      qc.invalidateQueries({ queryKey: ["staff"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const unlock = useMutation({
    mutationFn: () => apiPost(`/admin/users/${row.id}/unlock`, {}),
    onSuccess: () => {
      toast.success(t({ en: "Sign-in unlocked", bn: "লগইনের লক খোলা হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["staff"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const removeMfa = useMutation({
    mutationFn: () => apiPost(`/admin/users/${row.id}/mfa/reset`, {}),
    onSuccess: () => {
      toast.success(t({ en: "Two-factor setup removed", bn: "টু-ফ্যাক্টর সেটআপ মুছে ফেলা হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["staff"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  // Their own goes through the profile, which asks for a code.
  const canRemoveMfa = !!row.mfa && !!current && row.id !== current.user.id;

  async function askRemoveMfa() {
    const name = displayName(row);
    const ok = await prompt({
      title: t({
        en: `Remove the two-factor setup of ${name}?`,
        bn: `${name}-এর টু-ফ্যাক্টর সেটআপ মুছে ফেলবেন?`,
      }),
      description: t({
        en: "First speak to them yourself, by phone or in person, and make sure they asked for this. Afterwards the password alone is enough to sign in and set up a new phone. They are signed out everywhere. If their role requires two-factor authentication, they set it up again.",
        bn: "আগে তাঁর সাথে ফোনে বা সামনাসামনি নিজে কথা বলে নিশ্চিত হোন যে তিনিই এটি চেয়েছেন। এরপর শুধু পাসওয়ার্ড দিয়েই লগইন করে নতুন ফোনে সেটআপ করা যাবে। তিনি সব জায়গা থেকে লগআউট হয়ে যাবেন। তাঁর রোলে টু-ফ্যাক্টর বাধ্যতামূলক হলে তাঁকে আবার সেটআপ করতে হবে।",
      }),
      confirmText: t({ en: "Remove", bn: "মুছে ফেলুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) removeMfa.mutate();
  }

  async function setActive(on: boolean) {
    if (!on) {
      const ok = await prompt({
        title: t({
          en: `Switch off ${displayName(row)}?`,
          bn: `${displayName(row)}-এর অ্যাকাউন্ট বন্ধ করবেন?`,
        }),
        description: t({
          en: "They are signed out everywhere at once and cannot use the admin until switched on again. Invites they sent that are still pending are cancelled, and their two-factor setup is removed (they set it up again if switched back on).",
          bn: "সাথে সাথে সব জায়গা থেকে লগআউট হয়ে যাবেন এবং আবার চালু না করা পর্যন্ত অ্যাডমিন ব্যবহার করতে পারবেন না। তাঁর পাঠানো যেসব আমন্ত্রণ এখনো গ্রহণ করা হয়নি সেগুলো বাতিল হবে, এবং তাঁর টু-ফ্যাক্টর সেটআপ মুছে যাবে (আবার চালু করলে নতুন করে সেটআপ করতে হবে)।",
        }),
        confirmText: t({ en: "Switch off", bn: "বন্ধ করুন" }),
        cancelText: t({ en: "Cancel", bn: "বাতিল" }),
      });
      if (!ok) return;
    }
    toggle.mutate(on);
  }

  return (
    <Table.Row ref={line} className={linked ? "bg-ui-bg-highlight" : undefined}>
      <Table.Cell>
        <div className="flex flex-col">
          <Text size="small" weight="plus">
            {displayName(row)}
          </Text>
          {displayName(row) !== row.email && (
            <Text size="small" className="text-ui-fg-subtle">
              {row.email}
            </Text>
          )}
        </div>
      </Table.Cell>
      <Table.Cell>
        {role ? (
          <div className="flex flex-col">
            <span>{t(role.name)}</span>
            {location && (
              <Text size="xsmall" className="text-ui-fg-subtle">
                {location}
              </Text>
            )}
          </div>
        ) : props.pending ? (
          "—"
        ) : (
          <Badge color="orange" size="2xsmall">
            {t({ en: "No role yet", bn: "এখনো রোল দেওয়া হয়নি" })}
          </Badge>
        )}
        {actions.note && (
          <Text size="xsmall" className="text-ui-fg-muted">
            {t(actions.note)}
          </Text>
        )}
      </Table.Cell>
      <Table.Cell>
        {row.disabled === undefined ? (
          "—"
        ) : row.role === DEVELOPER_ROLE ? (
          <SupportCell row={row} action={actions.support} />
        ) : actions.toggleActive ? (
          <Switch
            checked={!row.disabled}
            disabled={toggle.isPending}
            onCheckedChange={setActive}
            aria-label={t({
              en: `Account on for ${row.email}`,
              bn: `${row.email}-এর অ্যাকাউন্ট চালু`,
            })}
          />
        ) : (
          <Badge color={row.disabled ? "grey" : "green"} size="2xsmall">
            {row.disabled ? t({ en: "Off", bn: "বন্ধ" }) : t({ en: "On", bn: "চালু" })}
          </Badge>
        )}
        {row.locked && (
          <div className="mt-1 flex items-center gap-x-2">
            <Badge color="red" size="2xsmall">
              {row.locked.everywhere
                ? t({ en: "Sign-in locked", bn: "লগইন লক করা আছে" })
                : t({ en: "Locked on some networks", bn: "কিছু নেটওয়ার্কে লগইন লক করা আছে" })}
            </Badge>
            {hasAll(me, "staff.manage") && (
              <Button
                size="small"
                variant="transparent"
                disabled={unlock.isPending}
                onClick={() => unlock.mutate()}
              >
                {t({ en: "Unlock", bn: "লক খুলুন" })}
              </Button>
            )}
          </div>
        )}
      </Table.Cell>
      {props.showMfa && (
        <Table.Cell>
          <Badge color={row.mfa ? "green" : "grey"} size="2xsmall">
            {row.mfa ? t({ en: "On", bn: "চালু" }) : t({ en: "Off", bn: "বন্ধ" })}
          </Badge>
        </Table.Cell>
      )}
      <Table.Cell className="text-right">
        {(actions.changeRole || canRemoveMfa || (props.pending && actions.toggleActive)) && (
          <DropdownMenu>
            <DropdownMenu.Trigger asChild>
              <IconButton
                size="small"
                variant="transparent"
                aria-label={t({ en: "Actions", bn: "অপশন" })}
              >
                <EllipsisHorizontal />
              </IconButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content>
              {actions.changeRole && (
                <DropdownMenu.Item onClick={() => setEditing(true)}>
                  {t({ en: "Change role", bn: "রোল বদলান" })}
                </DropdownMenu.Item>
              )}
              {canRemoveMfa && (
                <DropdownMenu.Item disabled={removeMfa.isPending} onClick={askRemoveMfa}>
                  {t({ en: "Remove two-factor setup", bn: "টু-ফ্যাক্টর সেটআপ মুছে ফেলুন" })}
                </DropdownMenu.Item>
              )}
              {/* While the staff API is pending the on/off state is unknown: offer both. */}
              {props.pending && actions.toggleActive && (
                <>
                  <DropdownMenu.Item onClick={() => setActive(true)}>
                    {t({ en: "Switch on", bn: "চালু করুন" })}
                  </DropdownMenu.Item>
                  <DropdownMenu.Item onClick={() => setActive(false)}>
                    {t({ en: "Switch off", bn: "বন্ধ করুন" })}
                  </DropdownMenu.Item>
                </>
              )}
            </DropdownMenu.Content>
          </DropdownMenu>
        )}
        {editing && (
          <ChangeRoleDrawer
            row={row}
            roles={props.assignable}
            locations={props.locations}
            open={editing}
            onOpenChange={setEditing}
          />
        )}
      </Table.Cell>
    </Table.Row>
  );
}

function PendingInvites({ roles, canManage }: { roles: RoleInfo[]; canManage: boolean }) {
  const { lang, t } = useLang();
  const prompt = usePrompt();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["invites"],
    queryFn: () => apiGet<{ invites: Invite[] }>("/admin/invites", { limit: 100 }),
  });
  // The role each invite gives is kept on our side (not in the invite's metadata).
  const { data: inviteRoles } = useQuery(invitesInfo);
  const { canAny } = usePermissions();
  const mayCopy = (id: string, linkIds = inviteRoles?.link_ids) =>
    canAny("staff.manage") || !!linkIds?.includes(id);
  const pending = (data?.invites ?? []).filter((i) => !i.accepted);
  const act = useMutation({
    mutationFn: ({ id, kind }: { id: string; kind: "resend" | "revoke" }) =>
      kind === "resend"
        ? apiPost(`/admin/invites/${id}/resend`, {})
        : apiDelete(`/admin/invites/${id}`),
    onSuccess: (_d, v) => {
      if (v.kind === "resend") {
        void toastSent(
          qc,
          t,
          { en: "Invite sent again", bn: "আমন্ত্রণ আবার পাঠানো হয়েছে" },
          (linkIds) => mayCopy(v.id, linkIds),
        );
      } else {
        toast.success(t({ en: "Invite cancelled", bn: "আমন্ত্রণ বাতিল হয়েছে" }));
      }
      qc.invalidateQueries({ queryKey: ["invites"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const copy = useMutation({
    mutationFn: async (id: string) => {
      const link = apiPost<{ token: string }>(`/admin/staff/invites/${id}/link`, {}).then(
        ({ token }) => `${window.location.origin}/app/invite?token=${encodeURIComponent(token)}`,
      );
      // The promise goes in as it is: Safari copies only inside the click itself.
      const text = link.then((url) => new Blob([url], { type: "text/plain" }));
      await navigator.clipboard
        .write([new ClipboardItem({ "text/plain": text })])
        .catch(async () => {
          await link; // a refusal of the server says why itself
          throw new Error("The link could not be copied. Try again, or use another browser.");
        });
    },
    onSuccess: () =>
      toast.success(
        t({
          en: "Link copied. Send it only to this person: it works once.",
          bn: "লিংক কপি হয়েছে। শুধু এই ব্যক্তিকে পাঠান: এটি একবারই কাজ করে।",
        }),
      ),
    onError: (e) => toast.error(t(errorText(e))),
  });
  async function revoke(i: Invite) {
    const ok = await prompt({
      title: t({ en: "Cancel this invite?", bn: "এই আমন্ত্রণ বাতিল করবেন?" }),
      description: t({
        en: `${i.email}: the link in the invite stops working at once. To let this person in later, send a new invite.`,
        bn: `${i.email}: আমন্ত্রণের লিংকটি সাথে সাথে বন্ধ হয়ে যাবে। পরে এই ব্যক্তিকে অ্যাডমিনে ঢুকতে দিতে চাইলে নতুন আমন্ত্রণ পাঠান।`,
      }),
      confirmText: t({ en: "Cancel invite", bn: "আমন্ত্রণ বাতিল করুন" }),
      cancelText: t({ en: "Keep it", bn: "রেখে দিন" }),
    });
    if (ok) act.mutate({ id: i.id, kind: "revoke" });
  }
  if (!pending.length) return null;
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Waiting invites", bn: "অপেক্ষায় থাকা আমন্ত্রণ" }}
        help={{
          en: "People who have not accepted yet. They get the chosen role when they accept; check it above afterwards.",
          bn: "যাঁরা এখনো আমন্ত্রণ গ্রহণ করেননি। গ্রহণ করলে বেছে নেওয়া রোল পাবেন; পরে ওপরের তালিকায় মিলিয়ে দেখুন।",
        }}
        langSwitch={false}
        level="h2"
      />
      <ScrollTable label={{ en: "Waiting invites", bn: "অপেক্ষায় থাকা আমন্ত্রণ" }}>
        <Table.Body>
          {pending.map((i) => {
            const role = roles.find((r) => r.key === inviteRoles?.roles[i.id]);
            const expired = new Date(i.expires_at) < new Date();
            return (
              <Table.Row key={i.id}>
                <Table.Cell>{i.email}</Table.Cell>
                <Table.Cell>{role ? t(role.name) : "—"}</Table.Cell>
                <Table.Cell>
                  {expired ? (
                    <Badge color="red" size="2xsmall">
                      {t({ en: "Expired", bn: "মেয়াদ শেষ" })}
                    </Badge>
                  ) : (
                    shortDay(i.expires_at, lang)
                  )}
                </Table.Cell>
                <Table.Cell className="text-right">
                  {canManage && (
                    <div className="flex justify-end gap-x-2">
                      {!expired && mayCopy(i.id) && (
                        <Button size="small" variant="secondary" onClick={() => copy.mutate(i.id)}>
                          {t({ en: "Copy link", bn: "লিংক কপি করুন" })}
                        </Button>
                      )}
                      {/* The server's rule (invite-write-guard): only invites this role may
                          send; an expired one is sent again by staff.manage only. */}
                      {mayCopy(i.id) && (!expired || canAny("staff.manage")) && (
                        <Button
                          size="small"
                          variant="secondary"
                          disabled={act.isPending}
                          onClick={oneClick(() => act.mutate({ id: i.id, kind: "resend" }))}
                        >
                          {t({ en: "Resend", bn: "আবার পাঠান" })}
                        </Button>
                      )}
                      {mayCopy(i.id) && (
                        <Button
                          size="small"
                          variant="transparent"
                          disabled={act.isPending}
                          onClick={oneClick(() => void revoke(i))}
                        >
                          {t({ en: "Cancel invite", bn: "আমন্ত্রণ বাতিল করুন" })}
                        </Button>
                      )}
                    </div>
                  )}
                </Table.Cell>
              </Table.Row>
            );
          })}
        </Table.Body>
      </ScrollTable>
    </Container>
  );
}

const StaffRolesPage = () => {
  const { t } = useLang();
  const { me, can, canAny, isLoading } = usePermissions();
  const allowed = canAny("staff.manage", "staff.invite_limited");
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: loadStaff, enabled: allowed });
  const rolesQ = useQuery({
    queryKey: ["roles"],
    queryFn: () => apiGet<{ roles: RoleInfo[] }>("/admin/roles"),
    enabled: allowed,
  });
  const locationsQ = useQuery({
    queryKey: ["stock-locations"],
    queryFn: () =>
      apiGet<{ stock_locations: LocationOption[] }>("/admin/stock-locations", { limit: 100 }),
    enabled: allowed,
  });
  if (isLoading) return null;
  if (!allowed) return <NoAccess />;

  const roles = rolesQ.data?.roles ?? [];
  const locations = locationsQ.data?.stock_locations ?? [];
  const assignable = assignableRoles(me, roles);
  const staff = staffQ.data?.staff ?? [];

  return (
    <div className="flex flex-col gap-y-3">
      <Container className="divide-y p-0">
        <PageHeader
          title={{ en: "Roles & staff", bn: "রোল ও স্টাফ" }}
          help={{
            en: "Each person has one role. The role decides what they can see and change.",
            bn: "প্রত্যেকের একটি রোল থাকে। রোল অনুযায়ী তিনি কী দেখতে ও বদলাতে পারবেন তা ঠিক হয়।",
          }}
          actions={
            assignable.length > 0 && (
              <InviteDrawer roles={inviteRoles(assignable)} locations={locations} />
            )
          }
        />
        {staffQ.data?.pending && <ApiPending api="GET /admin/staff" />}
        {staffQ.isError && (
          <div className="px-6 py-4">
            <Text className="text-ui-fg-error">{t(errorText(staffQ.error))}</Text>
          </div>
        )}
        <ScrollTable label={{ en: "Staff", bn: "স্টাফ" }}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "Name", bn: "নাম" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Role", bn: "রোল" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Account on", bn: "অ্যাকাউন্ট চালু" })}</Table.HeaderCell>
              {can("staff.manage") && (
                <Table.HeaderCell>{t({ en: "Two-factor", bn: "টু-ফ্যাক্টর" })}</Table.HeaderCell>
              )}
              <Table.HeaderCell />
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {staff.map((row) => (
              <StaffTableRow
                key={row.id}
                row={row}
                staff={staff}
                roles={roles}
                assignable={assignable}
                locations={locations}
                pending={!!staffQ.data?.pending}
                showMfa={can("staff.manage")}
              />
            ))}
          </Table.Body>
        </ScrollTable>
      </Container>
      <PendingInvites roles={roles} canManage={assignable.length > 0} />
      {can("staff.manage") && <RolesCard roles={roles} staff={staff} />}
    </div>
  );
};

export const config = defineRouteConfig({ label: "Roles & staff", icon: Users });

export default StaffRolesPage;
