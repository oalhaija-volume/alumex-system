# Internal employee chat

Chat extends the existing Next.js App Router application, Supabase session identity, PostgreSQL database, private Supabase Storage, and Supabase Realtime. It uses the existing Arabic/English preference and RTL layout. It adds no external messaging service or package dependency.

The employee panel follows a familiar WhatsApp-style structure with Alumex colors: a conversation sidebar and active thread on desktop, list-to-thread navigation on mobile, initials avatars, grouped message bubbles, date separators, sent/read checkmarks, and compact attachment, microphone, and send controls. The desktop panel stays nonmodal so the surrounding workspace remains usable.

## Setup and rollout

1. Review `supabase/migrations/20261210010000_employee_chat.sql`, `supabase/migrations/20261210020000_chat_admin_support.sql`, and `supabase/migrations/20261210030000_chat_general_files.sql` alongside the existing migration history. Apply them in order to an isolated staging Supabase project first using the project's normal migration process. The follow-ups enable automatic Admin support and private general file uploads up to 5 MiB without rewriting the original migrations or creating conversations. Do not apply production migrations or deploy without explicit authorization.
2. Confirm the application's existing Supabase configuration is present in the deployment: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or the existing `NEXT_PUBLIC_SUPABASE_ANON_KEY` fallback), and server-only `SUPABASE_SERVICE_ROLE_KEY`. No new environment variables are required. Never put the service-role credential in a public variable. No environment values were changed by this implementation.
3. The migration creates the private `employee-chat` bucket, tables, indexes, access policies, functions, and Realtime publication entries. Confirm the bucket remains private and `chat_messages`, `chat_conversations`, and `chat_participants` are published in Supabase Realtime. Authenticated clients have no unrestricted bucket upload or download policy. Application routes authorize a specific private signed upload, verify the stored bytes before finalization, and authorize short-lived private download links.
4. Support chat between active `Admin` accounts and employees is available automatically in both directions. Open the chat panel, choose **New conversation**, and select an Admin for system support; Admins can select any active employee. No contact-pair setup is required for these conversations, including newly activated employees and Admin accounts. Existing active `Admin` profiles receive an explicit chat-monitoring grant during the original migration. New Admin accounts can manage settings but require an explicit monitoring grant. Sign in as an active Admin and open `/admin/chat` to review monitoring grants or add additional employee-to-employee pairs under **Contact permissions & settings**.
5. Run the database fixture in an isolated staging database, using the repository's database test conventions. It creates isolated test identities inside a transaction and rolls them back. Do not run fixture tests against real conversations. Complete a two-device staging exercise with isolated accounts before enabling employee pairs in production.
6. Serve production through HTTPS. Browser microphone recording requires a secure context (HTTPS, with localhost allowed for development). Text and file messaging remain available when recording is unsupported or microphone permission is refused.
7. Start local development with `npm run dev`; the configured URL is `http://localhost:3003`.

## Permissions and ownership

Contacts are **mutual**. An active `Admin` account and any active employee can discover and message each other automatically for system support. Admins can contact all active employees, and active employees can contact Admins without requesting a manual grant. The database evaluates the current profile role and active status on each request, so newly activated accounts receive this support access automatically. This does not create conversations or expose other employees' private conversations.

Other employee-to-employee contacts require explicit allowed pairs. There are no automatic department or broad Sales/Finance grants. Only these additional employee pairs appear in the manual contact controls; Admin support is always available while both accounts meet the active, non-owner requirements. Changing a profile away from `Admin` removes the automatic support permission unless an explicit ordinary employee pair still permits contact. Existing conversation history remains available to its active participants under the normal history policy.

The existing `Company Owner` role identifies hidden owner accounts; no name, email address, or hardcoded user ID identifies them. Owners are excluded from contact search and selection, and conversation creation and sending reject owner pairs in database authorization. Knowing an owner's user ID does not grant access. If an employee's role changes to Company Owner, their conversations are hidden from employee participant access and remain available to authorized monitoring administrators. This owner-hiding rule is stricter than ordinary contact revocation.

Revoking an additional employee-to-employee pair immediately blocks new messages and attachment reservations between those employees. Removing an explicit pair involving an active Admin does not disable automatic support access. Existing participants retain read access to saved history and attachments. Read receipts may continue to update when those participants actually view historical messages. Deactivated accounts lose access. Only active participants can read their own conversation tables or receive the corresponding Realtime changes.

Monitoring is a separate, explicit permission. A monitoring grant allows read-only review of every employee conversation and its attachments without making the reviewer a participant or changing employee receipts. Each monitoring list, history, and attachment access writes an audit record with actor, conversation where applicable, action, and timestamp. Application logs must not include message contents. Monitoring access does not allow message creation, impersonation, editing, or deletion. Only active Admin accounts can manage contact permissions, monitoring grants, limits, and orphan cleanup.

Employees see a notice explaining that this is a company communication channel and authorized administrators may review messages and attachments. The feature does **not** provide end-to-end encryption. HTTPS protects transport; the database and storage use the existing Supabase platform's access and storage protections.

## Persistence, ordering, and delivery

Conversations, both participants, messages, attachment records, per-participant read cursors, permissions, quotas, and audit events persist in PostgreSQL. A canonical unique pair prevents duplicate conversations, including concurrent requests. Per-conversation serialized sequence numbers provide message ordering. Each send carries a stable client UUID; retrying it reuses the same persisted message rather than inserting a duplicate.

Unread counts derive from persisted messages and each participant's monotonic read cursor, so refreshes and other devices use the same read state. Read updates are sent only for messages visibly displayed while the employee conversation is open and the document has focus. Monitoring never calls the employee read endpoint. Status labels are **sent** and **read**; the application does not claim verified device delivery.

The panel subscribes to Supabase PostgreSQL changes under participant RLS and refreshes after reconnects. It also periodically reconciles while visible to recover missed events. Older history uses a bounded sequence cursor. Closing the panel keeps component state; reopening or refreshing restores saved database history. Unsaved drafts and in-progress recordings are not durable messages.

## Attachments and limits

All file formats are accepted, including documents, spreadsheets, archives, images, video, and files with unknown extensions. The maximum is **5 MiB per file** (5,242,880 bytes, shown as 5 MB in the interface), including voice recordings. Default file and voice-size limits are 5 MiB, and the recording duration remains **120 seconds**. Active Admin accounts can set smaller size limits on `/admin/chat`; the allowed range is 1 KiB through **5 MiB**, with voice duration 1 through **300 seconds**. Existing saved attachments remain available.

Uploads use an authenticated three-step flow so a full 5 MiB file does not pass through Vercel's function request-body limit. The application first applies its database-backed rate and contact-permission checks and reserves one private object. The browser then uploads raw bytes to that object's immutable signed Supabase Storage URL. A final authenticated application request reads the stored bytes, validates the actual size and permitted representation, and completes the attachment through a trusted server function. An attachment cannot be sent until completion succeeds. A transient completion failure retries the same reservation rather than creating another attachment. Closing the panel or changing accounts aborts the active browser upload.

Arbitrary files are stored with a safe `application/octet-stream` representation and are downloaded as files. They are never rendered as application HTML, scripts, SVG, or embedded documents. Verified JPEG images retain their private image preview; recordings made through the voice controls retain their verified audio player and duration. PDFs and other files display file cards with name, size, format, and open/download actions. Selecting an ordinary audio file does not turn it into an unverified voice note. File names are sanitized server-side, and storage paths are generated by the server.

Every preview, open, download, and playback action starts at `/api/chat/attachments/[id]`, where participant access or an explicit monitoring grant is checked. The route issues a private signed Storage link valid for **60 seconds** to avoid proxying 5 MiB response bodies through the application function. Monitoring uses `?monitor=1` and is audited before the link is issued. The bucket remains private; no public object URLs or persistent signed URLs are stored in messages. A previously issued private download link can remain usable until its short expiry.

The recording controls request microphone permission only when recording starts. They offer stop, duration display, preview, cancel, and send, and release microphone tracks on stop, cancel, component close, and unmount. The browser selects a supported MediaRecorder format; standard WebM/Opus, Ogg/Opus, and MP4/AAC containers are validated server-side, including their measured duration. Exotic WebM lacing and Ogg/Vorbis are rejected with a useful error instead of being accepted without validation. Unavailable or denied recording produces a useful message. Audio is subject to the same private access checks as other attachments.

Uploads are reserved before storage and linked atomically during message sending. A failed send can be retried with its original client UUID. Signed upload capabilities expire after two hours and do not allow overwriting an existing object. Failed signed uploads are marked for deletion and their object is removed when possible, while the reservation metadata is retained for 24 hours. This lets cleanup catch any late upload using an already issued capability after that capability has expired.

The Admin **Clean up orphaned uploads** button calls `POST /api/chat/admin/cleanup`, processing at most 50 expired, unlinked uploads per run after **24 hours**. Linked conversation files are never candidates. No automatic production schedule is installed. Run this bounded cleanup periodically through an approved authenticated maintenance process or the Admin UI. No new environment variables or package dependencies are required.

## Verification and operations

Use isolated accounts to verify both employee and Admin paths. A browser API fixture verifies the rendered interface without writing employee data; it does not substitute for the database policy tests or staging Realtime and Storage checks. The SQL fixture verifies database authorization using isolated transaction-scoped identities. Required staging checks include simultaneous pair creation, direct RPC and attachment ID attacks, owner IDs, contact revocation, inactive accounts, monitor audit writes, immutable employee receipts during monitoring, actual 5 MiB general-file/JPEG/voice persistence, rejection above 5 MiB, private signed upload completion and short-lived downloads, two-device incoming messages, refresh recovery, and disconnected/reconnected behavior.

The focused monitoring browser fixture can be run with `npx playwright test tests/e2e/employee-chat-monitor.spec.ts --workers=1`; it covers desktop, mobile, and tablet in English and Arabic using isolated API fixtures.

Run all feature checks with:

```sh
node --test tests/chat-*.test.mjs
npx playwright test tests/e2e/employee-chat.spec.ts tests/e2e/employee-chat-monitor.spec.ts --workers=1
npx tsc --noEmit -p tests/tsconfig.application.json
npm run lint -- src
```

The TypeScript configuration checks the complete application source and chat browser tests while excluding archived source copies under `artifacts`. It does not change the production build configuration. The unit checks include a transaction-scoped embedded PostgreSQL test when the existing repository-local PGlite tool is present; otherwise that test explicitly skips and the SQL fixture must be run against a disposable database. Browser media fixtures contain only generated test images and synthetic audio.

The employee API is under `/api/chat`; monitoring and settings are under `/api/chat/monitor` and `/api/chat/admin`. Errors return private, non-cacheable responses. Rate and quota enforcement is database-backed so it is shared across application instances. Message text is rendered as React text rather than HTML. Service-role storage credentials remain in server modules.

A migration that has not been applied, missing Supabase credentials, unavailable Realtime publication, or absent private Storage prevents the corresponding production behavior. The UI should show errors or reconnecting status; no local mock data is used in the application. Production verification requires a configured staging environment and isolated authenticated users.
