"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Modal, Select, cx } from "@technova/ui";
import { useState, type FormEvent, type ReactNode } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { STAFF_ROLES as T } from "../../lib/messages.ts";
import { oldAdminPage } from "../../lib/nav.ts";
import { oneClick } from "../../lib/one-click.ts";
import {
  canManage,
  displayName,
  inviteBody,
  inviteLink,
  inviteLinkPath,
  invitePath,
  inviteRoles,
  isExpired,
  needsLocation,
  roleBody,
  rowActions,
  staffError,
  staffPath,
  waitingInvites,
  type Invite,
  type InviteInfo,
  type LocationOption,
  type RoleInfo,
  type StaffRow,
} from "../../lib/staff-roles.ts";
import { QueryView } from "../screen-state.tsx";
import {
  Card,
  PageHeader,
  ResponsiveTable,
  pillClass,
  useToast,
  type Column,
} from "../ui/index.ts";

type Props = { permissions: readonly string[]; myId: string | null; storeHost: string };

const STAFF = ["staff"] as const;
const INVITES = ["staff-invites"] as const;

/**
 * Settings → Staff: the old admin's Roles & staff page for the jobs staff do every week: see who
 * has which role, invite (with the copyable link when no email goes out), and, for the Owner,
 * change a role or switch an account off. Every change is the API's own route, checked and
 * audited there. The rest (unlock, two-factor, support access, the roles' rights) stays in the
 * old admin, linked below.
 */
export function StaffScreen({ permissions, myId, storeHost }: Props) {
  const staff = useQuery({
    queryKey: STAFF,
    queryFn: () => adminFetch<{ staff: StaffRow[] }>("/admin/staff"),
  });
  const roles = useQuery({
    queryKey: ["roles"],
    queryFn: () => adminFetch<{ roles: RoleInfo[] }>("/admin/roles"),
  });
  // Only a showroom or warehouse role needs them; without `stock.view` the form says so.
  const locations = useQuery({
    queryKey: ["stock-locations"],
    queryFn: () =>
      adminFetch<{ stock_locations: LocationOption[] }>(
        "/admin/stock-locations?limit=100&fields=id,name",
      ),
  });
  const [inviting, setInviting] = useState(false);
  const allRoles = roles.data?.roles ?? [];
  const offered = inviteRoles(permissions, allRoles);
  const old = oldAdminPage(storeHost, "/settings/staff-roles");
  // A17 (146:1126) puts the activity log beside Invite; it is in the old admin for now.
  const activity = permissions.includes("audit.view")
    ? oldAdminPage(storeHost, "/settings/activity-log")
    : null;

  return (
    <main className="flex flex-col gap-4.5">
      <PageHeader
        title={T.title}
        meta={T.meta}
        back={{ href: "/settings", label: T.back }}
        actions={
          <>
            {activity ? (
              <a
                href={activity}
                target="_blank"
                rel="noopener noreferrer"
                className={pillClass("secondary")}
              >
                {T.activity}
              </a>
            ) : null}
            {offered.length ? (
              <button
                type="button"
                className={pillClass("primary")}
                onClick={() => setInviting(true)}
              >
                {T.invite}
              </button>
            ) : null}
          </>
        }
      />
      <QueryView query={staff}>
        {(data) => (
          <StaffCard
            rows={data.staff}
            roles={allRoles}
            locations={locations.data?.stock_locations ?? []}
            permissions={permissions}
            myId={myId}
          />
        )}
      </QueryView>
      <WaitingInvites roles={allRoles} permissions={permissions} storeHost={storeHost} />
      {old ? (
        <p className="text-body-sm text-fg-muted">
          <a
            href={old}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-brand-primary-text hover:underline"
          >
            {T.more}
          </a>
        </p>
      ) : null}
      {inviting ? (
        <InviteModal
          roles={offered}
          locations={locations.data?.stock_locations ?? []}
          onClose={() => setInviting(false)}
        />
      ) : null}
    </main>
  );
}

/** A17's small status pill: green when on, red when off. */
function Pill({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span
      className={cx(
        "inline-flex w-fit rounded-full px-2.5 py-0.5 text-caption font-semibold",
        on
          ? "bg-status-success-soft text-status-success-text"
          : "bg-status-danger-soft text-status-danger-text",
      )}
    >
      {children}
    </span>
  );
}

function StaffCard({
  rows,
  roles,
  locations,
  permissions,
  myId,
}: {
  rows: StaffRow[];
  roles: RoleInfo[];
  locations: LocationOption[];
  permissions: readonly string[];
  myId: string | null;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<StaffRow | null>(null);
  const [asking, setAsking] = useState<StaffRow | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const toggle = useMutation({
    mutationFn: ({ row, on }: { row: StaffRow; on: boolean }) =>
      adminFetch(staffPath(row.id, on ? "enable" : "disable"), { method: "POST", body: {} }),
    onSuccess: (_d, { on }) => {
      setProblem(null);
      toast({ variant: "success", message: on ? T.done.switchedOn : T.done.switchedOff });
      void qc.invalidateQueries({ queryKey: STAFF });
    },
    onError: (e) => setProblem(T.errors[staffError(e)]),
  });
  const roleName = (key: string | null) => roles.find((r) => r.key === key)?.name.en ?? key;
  const placeName = (id: string | null | undefined) =>
    id ? (locations.find((l) => l.id === id)?.name ?? null) : null;

  const columns: Column<StaffRow>[] = [
    {
      key: "name",
      header: T.name,
      phone: "title",
      cell: (row) => (
        <div className="flex min-w-0 flex-col">
          <span className="font-semibold break-words">
            {displayName(row)}
            {row.id === myId ? <span className="text-fg-muted"> · {T.you}</span> : null}
          </span>
          {displayName(row) !== row.email ? (
            <span className="text-body-sm break-all text-fg-muted">{row.email}</span>
          ) : null}
        </div>
      ),
    },
    {
      key: "role",
      header: T.role,
      cell: (row) => {
        const note = rowActions(row, rows, permissions, myId).note;
        return (
          <div className="flex flex-col">
            <span>{row.role ? roleName(row.role) : T.noRole}</span>
            {note ? <span className="text-caption text-fg-muted">{T.notes[note]}</span> : null}
          </div>
        );
      },
    },
    {
      key: "place",
      header: T.place,
      // A showroom or warehouse role without a place works everywhere; other roles have none.
      cell: (row) =>
        placeName(row.location_id) ??
        (needsLocation(roles.find((r) => r.key === row.role)) ? T.allPlaces : "—"),
    },
    {
      key: "account",
      header: T.account,
      phone: "tag",
      cell: (row) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Pill on={!row.disabled}>{row.disabled ? T.off : T.on}</Pill>
          {row.locked ? (
            <span className="text-caption text-status-danger-text">
              {row.locked.everywhere ? T.locked : T.lockedSome}
            </span>
          ) : null}
        </div>
      ),
    },
    // Whether two-factor is set up: the API tells the Owner only.
    ...(canManage(permissions)
      ? [
          {
            key: "mfa",
            header: T.twoFactor,
            phone: "tag" as const,
            cell: (row: StaffRow) => (
              <Pill on={!!row.mfa}>
                {/* Named for screen readers; on a phone card, where no column header shows, for everyone. */}
                <span className="sr-only max-md:not-sr-only max-md:mr-1">{T.twoFactor} </span>
                {row.mfa ? T.on : T.off}
              </Pill>
            ),
          },
        ]
      : []),
    {
      key: "actions",
      header: <span className="sr-only">{T.actions}</span>,
      align: "end",
      cell: (row) => {
        const can = rowActions(row, rows, permissions, myId);
        const who = displayName(row);
        return (
          <div className="flex flex-wrap justify-end gap-2">
            {can.changeRole ? (
              <button
                type="button"
                className={pillClass("secondary")}
                aria-label={`${T.changeRole}: ${who}`}
                onClick={() => setEditing(row)}
              >
                {T.changeRole}
              </button>
            ) : null}
            {can.toggle ? (
              <button
                type="button"
                className={pillClass("ghost")}
                aria-label={`${row.disabled ? T.switchOn : T.switchOff}: ${who}`}
                disabled={toggle.isPending}
                onClick={() => (row.disabled ? toggle.mutate({ row, on: true }) : setAsking(row))}
              >
                {row.disabled ? T.switchOn : T.switchOff}
              </button>
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <Card title={T.staff}>
      {problem ? (
        <p role="alert" className="text-body-sm text-status-danger-text">
          {problem}
        </p>
      ) : null}
      <ResponsiveTable caption={T.staff} columns={columns} rows={rows} rowKey={(r) => r.id} />
      {editing ? (
        <RoleModal
          row={editing}
          roles={roles.filter((r) => r.key !== "developer")}
          locations={locations}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <Modal
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={T.switchOffAsk.title(asking ? displayName(asking) : "")}
        closeLabel={T.form.close}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setAsking(null)}>
              {T.form.cancel}
            </Button>
            <Button
              onClick={() => {
                if (asking) toggle.mutate({ row: asking, on: false });
                setAsking(null);
              }}
            >
              {T.switchOffAsk.confirm}
            </Button>
          </div>
        }
      >
        <p className="text-body text-fg-primary">{T.switchOffAsk.body}</p>
      </Modal>
    </Card>
  );
}

/** A showroom or warehouse role is always given for one place here ("all" stays in the old admin). */
function LocationField({
  locations,
  value,
  onChange,
}: {
  locations: LocationOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  if (!locations.length) return <p className="text-body-sm text-fg-muted">{T.form.noLocations}</p>;
  return (
    <Select
      label={T.form.location}
      placeholder={T.form.chooseLocation}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      options={locations.map((l) => ({ value: l.id, label: l.name }))}
    />
  );
}

function InviteModal({
  roles,
  locations,
  onClose,
}: {
  roles: RoleInfo[];
  locations: LocationOption[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ email: "", role: "", location: "" });
  const [problem, setProblem] = useState<string | null>(null);
  const body = inviteBody(form, roles);
  const role = roles.find((r) => r.key === form.role);
  const send = useMutation({
    mutationFn: () => adminFetch("/admin/staff/invites", { method: "POST", body }),
    onSuccess: async () => {
      // Did it go out by email? Without an answer, say it was sent.
      const info = await qc
        .fetchQuery({
          queryKey: INVITES,
          queryFn: () => adminFetch<InviteInfo>("/admin/staff/invites"),
          staleTime: 0,
        })
        .catch(() => null);
      void qc.invalidateQueries({ queryKey: ["invites"] });
      toast(
        info?.email_ready === false
          ? {
              variant: "warning",
              message: info.link_ids.length ? T.done.noEmail : T.done.noEmailAsk,
            }
          : { variant: "success", message: T.done.invited(body?.email ?? "") },
      );
      onClose();
    },
    onError: (e) => setProblem(T.errors[staffError(e)]),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (body && !send.isPending) send.mutate();
  };
  const invalidEmail =
    form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())
      ? T.form.invalidEmail
      : undefined;
  return (
    <Modal
      open
      onClose={onClose}
      title={T.invite}
      closeLabel={T.form.close}
      size="lg"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {T.form.cancel}
          </Button>
          <Button type="submit" form="staff-invite" disabled={!body} loading={send.isPending}>
            {T.form.send}
          </Button>
        </div>
      }
    >
      <form id="staff-invite" className="flex flex-col gap-3.5" onSubmit={submit}>
        <Input
          label={T.form.email}
          type="email"
          autoComplete="off"
          maxLength={254}
          value={form.email}
          error={invalidEmail}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
        <Select
          label={T.form.role}
          placeholder={T.form.chooseRole}
          value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value, location: "" })}
          options={roles.map((r) => ({ value: r.key, label: r.name.en }))}
        />
        {needsLocation(role) ? (
          <LocationField
            locations={locations}
            value={form.location}
            onChange={(location) => setForm({ ...form, location })}
          />
        ) : null}
        {problem ? (
          <p role="alert" className="text-body-sm text-status-danger-text">
            {problem}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

function RoleModal({
  row,
  roles,
  locations,
  onClose,
}: {
  row: StaffRow;
  roles: RoleInfo[];
  locations: LocationOption[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ role: row.role ?? "", location: row.location_id ?? "" });
  const [problem, setProblem] = useState<string | null>(null);
  const body = roleBody(form, roles);
  const role = roles.find((r) => r.key === form.role);
  const unchanged = form.role === row.role && form.location === (row.location_id ?? "");
  const save = useMutation({
    mutationFn: () => adminFetch(staffPath(row.id, "role"), { method: "POST", body }),
    onSuccess: () => {
      toast({ variant: "success", message: T.done.roleChanged });
      void qc.invalidateQueries({ queryKey: STAFF });
      onClose();
    },
    onError: (e) => setProblem(T.errors[staffError(e)]),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={T.form.roleFor(displayName(row))}
      closeLabel={T.form.close}
      size="lg"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {T.form.cancel}
          </Button>
          <Button
            type="submit"
            form="staff-role"
            disabled={!body || unchanged}
            loading={save.isPending}
          >
            {T.form.save}
          </Button>
        </div>
      }
    >
      <form
        id="staff-role"
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (body && !unchanged && !save.isPending) save.mutate();
        }}
      >
        <Select
          label={T.form.role}
          placeholder={T.form.chooseRole}
          value={form.role}
          onChange={(e) => setForm({ role: e.target.value, location: "" })}
          options={roles.map((r) => ({ value: r.key, label: r.name.en }))}
        />
        {needsLocation(role) ? (
          <LocationField
            locations={locations}
            value={form.location}
            onChange={(location) => setForm({ ...form, location })}
          />
        ) : null}
        {problem ? (
          <p role="alert" className="text-body-sm text-status-danger-text">
            {problem}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

function WaitingInvites({
  roles,
  permissions,
  storeHost,
}: {
  roles: RoleInfo[];
  permissions: readonly string[];
  storeHost: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [problem, setProblem] = useState<string | null>(null);
  const invites = useQuery({
    queryKey: ["invites"],
    queryFn: () => adminFetch<{ invites: Invite[] }>("/admin/invites?limit=100"),
  });
  const info = useQuery({
    queryKey: INVITES,
    queryFn: () => adminFetch<InviteInfo>("/admin/staff/invites"),
  });
  // The Owner handles every invite; a Manager the ones the server lists as theirs to hand out.
  const mayHandle = (id: string) => canManage(permissions) || !!info.data?.link_ids.includes(id);
  const act = useMutation({
    mutationFn: ({ id, kind }: { id: string; kind: "resend" | "cancel" }) =>
      kind === "resend"
        ? adminFetch(`${invitePath(id)}/resend`, { method: "POST", body: {} })
        : adminFetch(invitePath(id), { method: "DELETE" }),
    onSuccess: (_d, { kind }) => {
      setProblem(null);
      toast({ variant: "success", message: kind === "resend" ? T.done.resent : T.done.cancelled });
      void qc.invalidateQueries({ queryKey: ["invites"] });
      void qc.invalidateQueries({ queryKey: INVITES });
    },
    onError: (e) => setProblem(T.errors[staffError(e)]),
  });
  const copy = useMutation({
    mutationFn: async (id: string) => {
      const link = adminFetch<{ token: string }>(inviteLinkPath(id), {
        method: "POST",
        body: {},
      }).then(({ token }) => {
        const url = inviteLink(storeHost, token);
        if (!url) throw new Error("no link");
        return url;
      });
      // The promise goes in as it is: Safari copies only inside the click itself.
      const text = link.then((url) => new Blob([url], { type: "text/plain" }));
      await navigator.clipboard
        .write([new ClipboardItem({ "text/plain": text })])
        .catch(async () => {
          await link; // a refusal of the server says why itself
          throw new Error("copy");
        });
    },
    onSuccess: () => {
      setProblem(null);
      toast({ variant: "success", message: T.done.copied });
    },
    onError: (e) =>
      setProblem(
        e instanceof Error && e.message === "copy" ? T.errors.copy : T.errors[staffError(e)],
      ),
  });
  // The invite the question is about; it cannot be undone.
  const [asking, setAsking] = useState<Invite | null>(null);
  const waiting = waitingInvites(invites.data?.invites ?? []);
  if (!waiting.length) return null;
  const roleName = (id: string) => {
    const key = info.data?.roles[id];
    return roles.find((r) => r.key === key)?.name.en ?? "—";
  };
  const columns: Column<Invite>[] = [
    {
      key: "email",
      header: T.form.email,
      phone: "title",
      cell: (i) => <span className="break-all">{i.email}</span>,
    },
    { key: "role", header: T.role, cell: (i) => roleName(i.id) },
    {
      key: "expires",
      header: T.expires,
      cell: (i) =>
        isExpired(i) ? (
          <span className="text-status-danger-text">{T.expired}</span>
        ) : (
          new Date(i.expires_at).toLocaleDateString("en-GB", {
            day: "numeric",
            month: "short",
            year: "numeric",
          })
        ),
    },
    {
      key: "actions",
      header: <span className="sr-only">{T.actions}</span>,
      align: "end",
      cell: (i) =>
        mayHandle(i.id) ? (
          <div className="flex flex-wrap justify-end gap-2">
            {!isExpired(i) && info.data?.link_ids.includes(i.id) ? (
              <button
                type="button"
                className={pillClass("secondary")}
                aria-label={`${T.copyLink}: ${i.email}`}
                disabled={copy.isPending}
                onClick={() => copy.mutate(i.id)}
              >
                {T.copyLink}
              </button>
            ) : null}
            <button
              type="button"
              className={pillClass("secondary")}
              aria-label={`${T.resend}: ${i.email}`}
              disabled={act.isPending}
              onClick={oneClick(() => act.mutate({ id: i.id, kind: "resend" }))}
            >
              {T.resend}
            </button>
            <button
              type="button"
              className={pillClass("ghost")}
              aria-label={`${T.cancelInvite}: ${i.email}`}
              disabled={act.isPending}
              onClick={oneClick(() => setAsking(i))}
            >
              {T.cancelInvite}
            </button>
          </div>
        ) : null,
    },
  ];
  return (
    <Card title={T.waiting}>
      <p className="text-body-sm text-fg-muted">{T.waitingHelp}</p>
      {problem ? (
        <p role="alert" className="text-body-sm text-status-danger-text">
          {problem}
        </p>
      ) : null}
      <ResponsiveTable caption={T.waiting} columns={columns} rows={waiting} rowKey={(i) => i.id} />
      <Modal
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={T.cancelInviteAsk.title(asking?.email ?? "")}
        closeLabel={T.form.close}
        // The second click of a double-click on "Cancel invite" lands here: it must not close.
        dismissOnBackdrop={false}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setAsking(null)}>
              {T.cancelInviteAsk.keep}
            </Button>
            <Button
              onClick={oneClick(() => {
                if (asking) act.mutate({ id: asking.id, kind: "cancel" });
                setAsking(null);
              })}
            >
              {T.cancelInviteAsk.confirm}
            </Button>
          </div>
        }
      >
        <p className="text-body text-fg-primary">{T.cancelInviteAsk.body}</p>
      </Modal>
    </Card>
  );
}
