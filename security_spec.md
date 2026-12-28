# EPOCH Firestore Security Specification (v2.0.0)

## 1. Data Invariants

1. **Single-Owner Private Access**: Only `owner@example.com` with `request.auth.token.firebase.sign_in_provider == 'google.com'` and `request.auth.token.email_verified == true` may read or write any document across all **34 collections**. Every document MUST bind `ownerId == request.auth.uid`.
2. **PII Isolation**: `/users/{userId}` forbids `list` operations and restricts `get`, `create`, `update` strictly to `userId == request.auth.uid` for the verified allowlisted owner.
3. **Immutable Audit & History Trails**: `/audit_logs/{logId}`, `/cognitive_timeline/{eventId}`, and `/state_snapshots/{snapshotId}` forbid both `update` and `delete`. `/reflections`, `/task_checkpoints`, `/skill_versions`, `/task_runs`, and `/dream_cycles` also enforce `allow delete: if false;`. `/messages` deletion requires cascading removal of the parent conversation (`!existsAfter(...)`).
4. **Relational Integrity**: Creating a `/messages/{messageId}` requires `exists(/databases/$(database)/documents/conversations/$(incoming().conversationId))` owned by `request.auth.uid`; creating `/skill_versions/{versionId}` requires an existing parent `/skills/{skillId}`; creating `/task_runs/{runId}` and `/task_checkpoints/{checkpointId}` requires an existing parent `/tasks/{taskId}`; `/kg_relations` requires existing source/target entities.
5. **Terminal State & Lifecycle Locking**: `/tasks/{taskId}` cannot be mutated once `status in ['completed', 'cancelled']`; `/task_runs/{runId}` creates as `'running'` and cannot be mutated once terminal; `/permission_requests/{requestId}` creates as `'pending'`, deletes only while `'pending'`, and cannot be mutated once terminal; `allow_timed` requires `expiresAt`; `deny_permanent` cannot revert to `allow_*`; `data_lineage.deleted` cannot revert `true -> false`; `dream_cycles` updates require `rolledBack == true`; `usage` counters are monotonic non-decreasing; `skills.successCount <= usageCount`.
6. **Strict Schema, URLs & Bounds**: Every document enforces `hasAll` + `hasOnly` on `create`, `affectedKeys().hasOnly(...)` on `update`, `isValidId()` on single-document paths, server-timestamp equality (`request.time`) on `createdAt`/`updatedAt`, HTTPS validation on `mcp_servers.endpointUrl` (when not `stdio_unavailable`) and optional `providers.baseUrl`, map size caps, and `.size()` caps synchronized with `FIRESTORE_LIMITS` in `src/services/firestoreRepo.ts`.
7. **Memory & Audit Categories**: `/memories` accepts all **9 categories** (`episodic`, `semantic`, `procedural`, `operational`, `reflective`, `preference`, `relational`, `prospective`, `contextual`). `/audit_logs` accepts all **14 categories** (including `backup`).

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Unauthenticated Read/Write**: `auth = null` attempting `get /settings/uid1`. Expected: `PERMISSION_DENIED`.
2. **Unauthorized Google Account**: `auth = { uid: 'other', token: { email: 'intruder@example.com', email_verified: true } }` attempting `create /conversations/c1`. Expected: `PERMISSION_DENIED`.
3. **Email Spoofing (Unverified)**: `auth = { uid: 'u1', token: { email: 'owner@example.com', email_verified: false } }` attempting `get /users/u1`. Expected: `PERMISSION_DENIED`.
4. **Identity Spoofing (`ownerId` mismatch)**: Verified owner setting `ownerId: 'different_uid'` on `create /memories/m1`. Expected: `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: Adding `isAdmin: true` to `create /permissions/p1`. Expected: `PERMISSION_DENIED`.
6. **ID Poisoning**: Document ID containing spaces, slashes, or >128 chars on `create /tasks/<150-char-id>`. Expected: `PERMISSION_DENIED`.
7. **Timestamp Forgery**: Providing a past client timestamp for `createdAt` instead of `request.time`. Expected: `PERMISSION_DENIED`.
8. **Audit Log Tampering**: Verified owner attempting `update` or `delete` on `/audit_logs/log1`. Expected: `PERMISSION_DENIED`.
9. **Terminal State Bypass**: Verified owner attempting `update` on `/permission_requests/pr1` after `existing().status == 'denied'`. Expected: `PERMISSION_DENIED`.
10. **Orphan Message Write**: Creating `/messages/msg1` pointing to non-existent `conversationId: 'ghost_conv'`. Expected: `PERMISSION_DENIED`.
11. **Value Poisoning (Size Overflow)**: Updating `/memories/m1` with a `content` string exceeding `8000` chars. Expected: `PERMISSION_DENIED`.
12. **Blanket List Scraping**: Listing `/users` or listing `/memories` without matching `resource.data.ownerId == request.auth.uid`. Expected: `PERMISSION_DENIED`.
