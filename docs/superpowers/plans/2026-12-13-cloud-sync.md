# Xiaobu cloud sync implementation plan

> For agentic workers, use the inline executing-plans workflow to implement this plan task by task.

**Goal** — Provide optional personal cross-device sync with offline reading.
**Architecture** — Supabase Auth and PostgreSQL behind the extension service worker. IndexedDB remains authoritative offline.
**Tech stack** — TypeScript, React, Manifest V3, SQL, Node tests, PGlite, Chrome.
**Spec** — [Personal sync](../specs/2026-12-13-cloud-sync-design.md)

## Global constraints

Preserve existing data and settings sync. Keep sync off until explicit consent. Keep privileged credentials out of clients, logs and exports.

## Review focus

Cover concurrent edits, stale deletion, missing network, session changes and context disclosure in tests.

## 1. Database

- [x] Write tests/cloud-db.test.cjs for two isolated identities, refused stale writes and retained deletion revisions. Run with node --test.
- [x] Implement supabase/sync.sql with RLS, per-user revision ordering and guarded batch writes. Repeat against PostgreSQL.

## 2. Local merge and transport

- [x] Add failing node tests for offline merging, privacy filters, account binding, credential handling and upgrade.
- [x] Add src/public/cloud/ modules and IndexedDB metadata. Worker pulls by revision and sends only changed records. Retry duplicate deliveries safely.
- [x] Re-run npm test and npm run check-types.

## 3. Extension

- [x] Add browser checks for two profiles using a local service with synthetic data.
- [x] Connect background scheduling and the settings form with login, consent, scopes, manual sync, health and sign out.
- [x] Run the build and confirm upgrade, UI, offline operation, cross-device delivery and deletion. Package and document the tested result.
