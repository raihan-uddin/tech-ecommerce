# Security builder: switching it on, and going back a release

The Security builder (door access and attendance packages) has its own switch, `security_builder`, in Theme & Layout (issue 606). Since issue 609 its packages can be saved, shared and quoted, in the same tables as CCTV packages. A release from before that **cannot read them**: one saved door package breaks that customer's whole list of saved packages, and a shared door link fails.

## When the switch may go on
All of these, in this order:
1. The release with issue 609 runs on the server.
2. **The release you would go back to has it too**: `cat /srv/<project>/previous-release` is a version with issue 609. `deploy.sh` goes back to that one by itself when a deploy fails, and it does not undo a migration. In short: switch on after the second release with this code, not the first.
3. The builder's pages, the wording of the door question and issue 1988 are done (HANDOFF).

## Going back to a release without it
Only needed when a security package may have been saved, shared or quoted. Check first, with `dc` from [README.md](README.md):
```sh
dc exec -T postgres psql -U postgres -d medusa -Atc "select (select count(*) from saved_package where builder = 'security' and deleted_at is null) + (select count(*) from shared_package where builder = 'security' and deleted_at is null) + (select count(*) from quotation where builder = 'security' and deleted_at is null)"
```
`0`: go back as in [rollback.md](rollback.md), nothing else to do. Otherwise, **before** the older release starts:
1. Switch `security_builder` off and publish the theme.
2. Take a backup ([backups.md](backups.md)).
3. While the newer release still runs, run the `down` of `Migration20261225030000` (module `builder_account`): `npx medusa db:rollback builder_account`. It undoes the newest migration of the module, one per call, so check first that this is the newest one: a second call would undo an older one. Checked on a test database; **unverified** in the production image: try it on a copy of the database.
4. Go back to the older release **directly after step 3**. In between, every quotation fails, CCTV and staff ones too, because the running release still uses the columns that are gone. If the two steps cannot follow each other at once, close the shop for that time.

What the down does:
- It hides every security package, link and quotation (`deleted_at` is set). Nothing is destroyed. CCTV and staff quotations stay as they are.
- It removes `quotation.builder` and `quotation.requested`. What was in `requested` (locks asked for and not charged) is lost for good. It is still printed on the quotation's PDF.
- **Personal data:** until the newer release is back and the rows are shown again, a customer's data export leaves the hidden rows out although the shop still holds them. Say so when you answer a request ([personal-data-requests.md](personal-data-requests.md)). Deleting a customer's data does remove them.

## Bringing the hidden rows back
The next deploy of a release with issue 609 runs the migration again and marks the rows as `security` again, but they **stay hidden**. Show them again only after that, once:
```sql
begin;
update saved_package set deleted_at = null where builder = 'security' and deleted_at is not null;
update quotation set deleted_at = null where builder = 'security' and deleted_at is not null;
update shared_package s set deleted_at = null
 where s.builder = 'security' and s.deleted_at is not null
   and s.fingerprint not like 'withdrawn:%'
   and (s.fingerprint not like 'quotation:%'
        or exists (select 1 from quotation q
                    where q.share_code = s.code and q.deleted_at is null))
   and not exists (select 1 from shared_package n
                    where n.fingerprint = s.fingerprint and n.deleted_at is null);
commit;
```
One other thing hides security rows: a share link that staff withdrew (issue 1786). Its fingerprint starts with `withdrawn:`, and the SQL leaves it withdrawn. A quotation's own link (`quotation:`) comes back only with its quotation, so not when the customer's data was erased in between. Customers and the cleanup job delete theirs for real, so the rest is exactly what the down hid. A link also stays hidden when the same package was shared again since.
