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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiPending, Help, NoAccess, PageHeader } from "../../../components/notices";
import { usePermissions } from "../../../lib/permissions";
import { apiDelete, apiGet, apiPost, errorMessage, isApiMissing } from "../../../lib/sdk";
import {
  assignableRoles,
  canCant,
  displayName,
  inviteRoles,
  rowActions,
  type RoleInfo,
  type StaffRow,
} from "../../../lib/staff";

type Invite = {
  id: string;
  email: string;
  accepted: boolean;
  expires_at: string;
  metadata?: { role?: string } | null;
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

/** Invite with a role; until POST /admin/staff/invites exists, the core invite carries the
 * chosen role in metadata (never trusted: the Owner assigns the role after acceptance). */
async function sendInvite(email: string, role: string) {
  try {
    return await apiPost("/admin/staff/invites", { email, role });
  } catch (err) {
    if (!isApiMissing(err)) throw err;
    return apiPost("/admin/invites", { email, metadata: { role } });
  }
}

function RolePreview({ role }: { role: RoleInfo }) {
  const en = canCant(role, "en");
  const bn = canCant(role, "bn");
  return (
    <div className="flex flex-col gap-y-3">
      <Help en={role.description.en} bn={role.description.bn} />
      <div>
        <Text size="small" weight="plus">
          Can · পারবেন
        </Text>
        <ul className="list-disc pl-5">
          {en.can.map((s, i) => (
            <li key={s}>
              <Text size="small">
                {s} <span className="text-ui-fg-muted">· {bn.can[i]}</span>
              </Text>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <Text size="small" weight="plus">
          Can’t · পারবেন না
        </Text>
        <ul className="list-disc pl-5">
          {en.cannot.map((s, i) => (
            <li key={s}>
              <Text size="small" className="text-ui-fg-subtle">
                {s} <span className="text-ui-fg-muted">· {bn.cannot[i]}</span>
              </Text>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function RoleSelect(props: { roles: RoleInfo[]; value: string; onChange: (v: string) => void }) {
  return (
    <Select value={props.value} onValueChange={props.onChange}>
      <Select.Trigger>
        <Select.Value placeholder="Pick a role · ভূমিকা বেছে নিন" />
      </Select.Trigger>
      <Select.Content>
        {props.roles.map((r) => (
          <Select.Item key={r.key} value={r.key}>
            {r.name.en} · {r.name.bn}
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
}

function InviteDrawer({ roles }: { roles: RoleInfo[] }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [roleKey, setRoleKey] = useState("");
  const role = roles.find((r) => r.key === roleKey);
  const invite = useMutation({
    mutationFn: () => sendInvite(email.trim(), roleKey),
    onSuccess: () => {
      toast.success(`Invite sent to ${email}`);
      qc.invalidateQueries({ queryKey: ["invites"] });
      setOpen(false);
      setEmail("");
      setRoleKey("");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <Drawer.Trigger asChild>
        <Button size="small">Invite staff</Button>
      </Drawer.Trigger>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>Invite staff · কর্মী আমন্ত্রণ</Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="invite-email">Email · ইমেইল</Label>
            <Input
              id="invite-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label>Role · ভূমিকা</Label>
            <RoleSelect roles={roles} value={roleKey} onChange={setRoleKey} />
          </div>
          {role && <RolePreview role={role} />}
        </Drawer.Body>
        <Drawer.Footer>
          <Drawer.Close asChild>
            <Button variant="secondary">Cancel</Button>
          </Drawer.Close>
          <Button
            disabled={!email.includes("@") || !role}
            isLoading={invite.isPending}
            onClick={() => invite.mutate()}
          >
            Send invite
          </Button>
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}

function ChangeRoleDrawer(props: {
  row: StaffRow;
  roles: RoleInfo[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const [roleKey, setRoleKey] = useState(props.row.role ?? "");
  const role = props.roles.find((r) => r.key === roleKey);
  const save = useMutation({
    mutationFn: () => apiPost(`/admin/users/${props.row.id}/role`, { role: roleKey }),
    onSuccess: () => {
      toast.success("Role changed");
      qc.invalidateQueries({ queryKey: ["staff"] });
      props.onOpenChange(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Drawer open={props.open} onOpenChange={props.onOpenChange}>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>Change role: {displayName(props.row)}</Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          {roleKey === "developer" && (
            <Help
              en="Developer accounts start switched off. Switch one on only for a support session."
              bn="ডেভেলপার অ্যাকাউন্ট শুরুতে বন্ধ থাকে। শুধু সাপোর্টের সময় চালু করুন।"
            />
          )}
          <RoleSelect roles={props.roles} value={roleKey} onChange={setRoleKey} />
          {role && <RolePreview role={role} />}
        </Drawer.Body>
        <Drawer.Footer>
          <Drawer.Close asChild>
            <Button variant="secondary">Cancel</Button>
          </Drawer.Close>
          <Button disabled={!role} isLoading={save.isPending} onClick={() => save.mutate()}>
            Save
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
  pending: boolean;
}) {
  const { row } = props;
  const { me } = usePermissions();
  const { data: current } = useQuery({
    queryKey: ["users-me"],
    queryFn: () => apiGet<{ user: { id: string } }>("/admin/users/me"),
  });
  const qc = useQueryClient();
  const prompt = usePrompt();
  const [editing, setEditing] = useState(false);
  const actions = rowActions(row, props.staff, me, current?.user.id);
  const role = props.roles.find((r) => r.key === row.role);

  const toggle = useMutation({
    mutationFn: (on: boolean) => apiPost(`/admin/users/${row.id}/${on ? "enable" : "disable"}`, {}),
    onSuccess: (_d, on) => {
      toast.success(on ? "Account switched on" : "Account switched off");
      qc.invalidateQueries({ queryKey: ["staff"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  async function setActive(on: boolean) {
    if (!on) {
      const ok = await prompt({
        title: `Switch off ${displayName(row)}?`,
        description:
          "They are signed out at once and cannot use the admin until switched on again. · সঙ্গে সঙ্গে সাইন আউট হবেন।",
        confirmText: "Switch off",
        cancelText: "Cancel",
      });
      if (!ok) return;
    }
    toggle.mutate(on);
  }

  return (
    <Table.Row>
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
          `${role.name.en} · ${role.name.bn}`
        ) : props.pending ? (
          "—"
        ) : (
          <Badge color="orange" size="2xsmall">
            No role yet · ভূমিকা নেই
          </Badge>
        )}
        {actions.note && (
          <Text size="xsmall" className="text-ui-fg-muted">
            {actions.note.en}
          </Text>
        )}
      </Table.Cell>
      <Table.Cell>
        {row.disabled === undefined ? (
          "—"
        ) : actions.toggleActive ? (
          <Switch
            checked={!row.disabled}
            disabled={toggle.isPending}
            onCheckedChange={setActive}
            aria-label={`Account on for ${row.email}`}
          />
        ) : (
          <Badge color={row.disabled ? "grey" : "green"} size="2xsmall">
            {row.disabled ? "Off · বন্ধ" : "On · চালু"}
          </Badge>
        )}
      </Table.Cell>
      <Table.Cell className="text-right">
        {(actions.changeRole || (props.pending && actions.toggleActive)) && (
          <DropdownMenu>
            <DropdownMenu.Trigger asChild>
              <IconButton size="small" variant="transparent" aria-label="Actions">
                <EllipsisHorizontal />
              </IconButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content>
              {actions.changeRole && (
                <DropdownMenu.Item onClick={() => setEditing(true)}>Change role</DropdownMenu.Item>
              )}
              {/* While the staff API is pending the on/off state is unknown: offer both. */}
              {props.pending && actions.toggleActive && (
                <>
                  <DropdownMenu.Item onClick={() => setActive(true)}>Switch on</DropdownMenu.Item>
                  <DropdownMenu.Item onClick={() => setActive(false)}>Switch off</DropdownMenu.Item>
                </>
              )}
            </DropdownMenu.Content>
          </DropdownMenu>
        )}
        {editing && (
          <ChangeRoleDrawer
            row={row}
            roles={props.assignable}
            open={editing}
            onOpenChange={setEditing}
          />
        )}
      </Table.Cell>
    </Table.Row>
  );
}

function PendingInvites({ roles, canManage }: { roles: RoleInfo[]; canManage: boolean }) {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["invites"],
    queryFn: () => apiGet<{ invites: Invite[] }>("/admin/invites", { limit: 100 }),
  });
  const pending = (data?.invites ?? []).filter((i) => !i.accepted);
  const act = useMutation({
    mutationFn: ({ id, kind }: { id: string; kind: "resend" | "revoke" }) =>
      kind === "resend"
        ? apiPost(`/admin/invites/${id}/resend`, {})
        : apiDelete(`/admin/invites/${id}`),
    onSuccess: (_d, v) => {
      toast.success(v.kind === "resend" ? "Invite sent again" : "Invite cancelled");
      qc.invalidateQueries({ queryKey: ["invites"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!pending.length) return null;
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title="Waiting invites"
        en="People who have not accepted yet. They get the chosen role when they accept; check it above afterwards."
        bn="যাঁরা এখনো আমন্ত্রণ গ্রহণ করেননি। গ্রহণ করলে বেছে নেওয়া ভূমিকা পাবেন; পরে ওপরে মিলিয়ে দেখুন।"
      />
      <Table>
        <Table.Body>
          {pending.map((i) => {
            const role = roles.find((r) => r.key === i.metadata?.role);
            const expired = new Date(i.expires_at) < new Date();
            return (
              <Table.Row key={i.id}>
                <Table.Cell>{i.email}</Table.Cell>
                <Table.Cell>{role ? role.name.en : "—"}</Table.Cell>
                <Table.Cell>
                  {expired ? (
                    <Badge color="red" size="2xsmall">
                      Expired
                    </Badge>
                  ) : (
                    new Date(i.expires_at).toLocaleDateString("en-GB")
                  )}
                </Table.Cell>
                <Table.Cell className="text-right">
                  {canManage && (
                    <div className="flex justify-end gap-x-2">
                      <Button
                        size="small"
                        variant="secondary"
                        onClick={() => act.mutate({ id: i.id, kind: "resend" })}
                      >
                        Resend
                      </Button>
                      <Button
                        size="small"
                        variant="transparent"
                        onClick={() => act.mutate({ id: i.id, kind: "revoke" })}
                      >
                        Cancel invite
                      </Button>
                    </div>
                  )}
                </Table.Cell>
              </Table.Row>
            );
          })}
        </Table.Body>
      </Table>
    </Container>
  );
}

const StaffRolesPage = () => {
  const { me, canAny, isLoading } = usePermissions();
  const allowed = canAny("staff.manage", "staff.invite_limited");
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: loadStaff, enabled: allowed });
  const rolesQ = useQuery({
    queryKey: ["roles"],
    queryFn: () => apiGet<{ roles: RoleInfo[] }>("/admin/roles"),
    enabled: allowed,
  });
  if (isLoading) return null;
  if (!allowed) return <NoAccess />;

  const roles = rolesQ.data?.roles ?? [];
  const assignable = assignableRoles(me, roles);
  const staff = staffQ.data?.staff ?? [];

  return (
    <div className="flex flex-col gap-y-3">
      <Container className="divide-y p-0">
        <PageHeader
          title="Roles & staff"
          en="Each person has one role. The role decides what they can see and change."
          bn="প্রত্যেকের একটি ভূমিকা থাকে। ভূমিকা অনুযায়ী তিনি কী দেখতে ও বদলাতে পারবেন তা ঠিক হয়।"
          actions={assignable.length > 0 && <InviteDrawer roles={inviteRoles(assignable)} />}
        />
        {staffQ.data?.pending && <ApiPending api="GET /admin/staff" />}
        {staffQ.isError && (
          <div className="px-6 py-4">
            <Text className="text-ui-fg-error">{errorMessage(staffQ.error)}</Text>
          </div>
        )}
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Name</Table.HeaderCell>
              <Table.HeaderCell>Role</Table.HeaderCell>
              <Table.HeaderCell>Account on</Table.HeaderCell>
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
                pending={!!staffQ.data?.pending}
              />
            ))}
          </Table.Body>
        </Table>
      </Container>
      <PendingInvites roles={roles} canManage={assignable.length > 0} />
    </div>
  );
};

export const config = defineRouteConfig({ label: "Roles & staff", icon: Users });

export default StaffRolesPage;
