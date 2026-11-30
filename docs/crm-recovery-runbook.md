# AptumCRM recovery runbook

## Coverage and operating status

Daily GitHub Actions exports the six CRM tables (including current cloud drafts) to a consistent JSON snapshot, gzip-compresses it, encrypts with age and uploads to private Cloudflare R2 `aptum-crm-backups`, prefix `daily/`. Daily retention: 90 days. Schedule 08:23 UTC, subject to GitHub scheduling delays. Manual run #2 passed upload and byte comparison; local decryption produced one student, one note and four revisions. A separate database-to-temporary-table rehearsal passed exact round-trip and latest revision checks. The downloaded snapshot has not yet been hash-compared with that rehearsal's source. A fresh-project restore is not yet tested.

## Recovering the archive

1. In Cloudflare R2, download the appropriate encrypted object from `daily/`. Choose a point before the incident; preserve the original.
2. On a trusted local machine with age installed, decrypt using the private recovery identity kept separately from R2 and GitHub: `age -d -i <identity-file> -o snapshot.json.gz <encrypted-file>`. Decompress locally using a gzip tool.
3. Keep the plaintext out of GitHub, chat, synced folders and public hosting. Validate JSON format `aptum-crm-snapshot-v1` (legacy, no drafts) or `aptum-crm-snapshot-v2` (includes drafts), one owner, arrays for owners/students/notes/settings/revisions and, for v2, drafts, owner and student relationships, and latest revision snapshots. Record counts, never record contents, in incident logs.
4. Remove temporary plaintext after the recovery; ordinary deletion is not secure erasure on all storage media.

## Restore into a fresh project only

Never import over existing CRM records as an emergency shortcut. Retain the original project and backups. Provision a separate authorised Supabase project (check plan/cost first). Apply the CRM foundation, backup role and durable lesson drafts migrations in order, disable public signup and anonymous sign-ins, create the new owner through Supabase Auth, and record the new owner UUID. Do not transfer authentication passwords or tokens; snapshots deliberately exclude them. The existing owner UUID can differ from the new owner.

Use a privileged local PostgreSQL session with verified TLS to the **new** project only. Stage the JSON privately, in a temporary table within a single transaction. Check the target project reference against the intended new project and confirm all six CRM tables are empty before loading. Validate source and destination schema versions. Never execute an unreviewed SQL generator from an archive.

Restore order: owners, students, notes, settings, drafts (v2 only), revisions. Draft IDs are student IDs; preserve note_id and lesson_at, including empty draft tombstones. Use typed JSON-to-record conversion; remap every owner_id to the newly created auth UUID, including owner_id inside each revision snapshot. Preserve record IDs, timestamps, deleted_at, archive state, preferences, and original revision numbers. Recreate the owner row with the mapped UUID.

The foundation's check_revision and capture_revision triggers are designed for ordinary writes, not historical imports. In the new empty project, a privileged transactional import must temporarily disable only those two named user triggers on crm_students, crm_notes and crm_settings, then re-enable them before commit. Disable only check_revision on crm_drafts during its historical import, then re-enable it before commit; drafts do not have separate historical revisions. Never disable RLS or foreign keys; never use session_replication_role to bypass integrity. Verify every restored row against the transformed source, check every current student, note and settings row has a matching latest revision, check counts, ensure all triggers enabled and roll back on any discrepancy. Do not commit until all checks pass. This fresh-project import sequence is a design, not an executed or approved production restore script.

Then verify owner-only access, anonymous/outsider denial, note editing and revision creation through a private preview. Change the CRM's public project configuration only after verification. Recreate the backup role and its scoped credentials using the backup-role migration and reconfigure workflow DSN/TLS host allowlist for the replacement project. Test backup/decryption again before switching traffic. Never put the new database password or age private identity in source control.

## Routine checks

Confirm the first scheduled run and inspect failures promptly. GitHub may delay scheduled workflows or disable them after inactivity. Check that new R2 files appear and occasionally rehearse decryption; a missing backup is an incident, not proof of an empty database. Keep the recovery identity backed up separately in a secure password manager or encrypted offline storage. A lost identity cannot be recovered from the public recipient. The 90-day expiration is a retention window, not permanent archival. R2 object write credentials can delete objects; consider a short bucket lock rule for recent copies and independent alerting after testing.

## Drafts (snapshot v2)

Drafts are autosaved in the owner-scoped crm_drafts table and included in v2 backups; they are not recorded as per-keystroke revision history. A submitted draft is cleared only after its final note is confirmed; a matching note ID and body suppress duplicate drafts on reload. Unacknowledged keystrokes can still be lost if the tab or device closes; the UI must indicate pending writes. The earlier v1 hash comparison remains valid for that snapshot only. Verify a v2 run and a fresh-project recovery before considering the expanded backup coverage fully tested.

## Release rehearsal — 30 November 2026

The locally decrypted v1 snapshot matched the expected SHA-256 of the database export exactly. An additional rollback-only v2 rehearsal reconstructed all six tables using a newly generated replacement owner UUID, including remapping owner_id within revision snapshots. Counts: 1 owner, 1 student, 1 note, 0 settings, 1 draft, 4 revisions. Exact row comparison and latest revision consistency passed; the original tables were unchanged. This uses temporary tables in the existing project; an actual fresh-project migration/auth/trigger/import and v2 ciphertext decryption remain untested.
