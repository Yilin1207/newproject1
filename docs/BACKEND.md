# Backend operation and API

## Repository audit

| Area | Existing implementation | Upgrade |
| --- | --- | --- |
| Client | Next.js App Router, Russian-language React pages, React Three Fiber and Rapier. The scene uses local physics, camera, controls and audio. | The same scene renders server results. The lobby and profile connect to the new room and account APIs. |
| Storage | PostgreSQL via pg, versioned SQL migrations, JSONB world snapshots and normalized participants/results. The repository has no SQLite backend. | Additional migrations preserve those tables and introduce accounts, session digests, friendships, invitations, action receipts, game events, ranked results and achievement definitions/unlocks. |
| Identity | A long-lived guest cookie identifies one profile. Room and solo replies previously carried member credentials. | Registration attaches an account to the existing player and revokes its guest secret. Separate devices have separate revocable sessions. Game access uses the request cookie and active membership. |
| Game engine | Pure rules in src/game/model.ts cover five items, three supplies, a bridge, a single battery, personal goals and storm outcomes. Co-op already locked the match before actions. Solo accepted snapshots. | Both new modes apply intents against the locked world. The server limits displacement and controls clocks, pickup, throw, delivery, repair, power, settlement and XP. Solo pause stops its clock. A separate compatibility path restores previous solo checkpoints. |
| Networking | The co-op page sent HTTP requests roughly every 180 ms. Joining the second player started the game immediately. | The page opens a Socket.IO room and resumes from PostgreSQL. Ready states and host start are persistent. One outstanding request per client and action IDs bound retries. |
| Profile and social | Profile settings and history already lived in PostgreSQL. demo-store.ts coordinates subscriptions, mutations and a browser storage import. Friend UI offered room codes. | Registered accounts have friends, invitations, ranked statistics and server-awarded achievements. The existing history, examples and recent-history badges remain available. |
| Browser state | Legacy localStorage data is imported on bootstrap. Session storage remembers the co-op tab and the admin panel. | The co-op tab stores its room code. Account cookies are HttpOnly. Renderer preferences, camera and input stay local during play. |
| Administration | Server-key administration already supported messages, maintenance, kicking, closing, online charts, results and audit events. | Account listing, blocking and database-provisioned admin sessions supplement the existing key workflow. Blocking invalidates sessions. |
| Tests | Node test runner, tsx and Playwright cover rules, PostgreSQL, co-op concurrency, solo recovery, administration and rendering. | Tests add account/session rotation, rankings, friends, ready/start authorization, live Socket.IO, reconnect and authoritative solo. Browser tests launch their own server on a free port. |

## Launch and migrations

Use Node.js 24.7 or newer and PostgreSQL. Node's built-in Argon2id implementation hashes passwords. Set DATABASE_URL in .env.local. Set TEST_DATABASE_URL in .env.test.local to a separate database with schema creation privileges. Each test fixture owns a temporary schema.

```sh
npm ci
npm run db:migrate
npm run db:seed
npm run dev
```

The seed adds optional achievement definitions and is repeatable. Open http://localhost:3000. For a production process run npm run build followed by npm start. The custom Node server serves both Next.js and Socket.IO. Deploy it on a long-running host with a WebSocket-capable HTTPS proxy. Set PUBLIC_ORIGIN to the exact external origin and COOKIE_SECURE=true behind TLS termination. The proxy should preserve the Host header. PORT defaults to 3000.

The migration runner stores checksums and serializes migration runs. Apply new numbered SQL files with npm run db:migrate. PostgreSQL enforces expression indexes, partial indexes and check constraints. The Prisma schema represents the tables and relations. Transactional game writes keep using pg to share one connection and row locks. After changing the SQL schema, point DATABASE_URL in the shell at a migrated development database and run npx prisma db pull followed by npx prisma generate. Prisma CLI reads shell variables or .env. The application and migration runner also load .env.local.

For the Compose stack, set POSTGRES_PASSWORD to a URL-safe random password in the shell or .env, then run docker compose up --build -d. Compose starts the app after database readiness and applies migrations. Set PUBLIC_ORIGIN when accessing the stack through another hostname. Set DISTRICT_ADMIN_KEY only when using key-based administration.

## HTTP API

JSON requests and responses use the same origin. Failures carry an HTTP status and an error string. Account operations use the district_session cookie. Guests can play. Social, leaderboard and user endpoints require a registered account.

| Method and path | Request and response |
| --- | --- |
| POST /api/auth/register | username, email, password. Username accepts 2–24 letters, digits, underscores or hyphens. Password accepts 12–256 characters. Claims the current guest profile and sets a session cookie. |
| POST /api/auth/login | email and password issue a fresh device session. |
| POST /api/auth/refresh, /api/auth/logout | Rotate or revoke the current session. Sessions expire after 30 days. |
| GET /api/auth/me | Current account ID, username and email. |
| GET /api/users/me, /api/users/{id} | Account identity, display name and character. Only the owner receives their email. |
| PATCH /api/users/me | Existing profile preference fields including name, character, notifications, reducedMotion, volume, sensitivity and quality. |
| GET /api/users/me/stats, /api/users/{id}/stats | Games, wins, losses, rescues, score statistics, playtime in seconds, items collected, completed objectives, XP, level and unlocks. |
| GET /api/games/history, /api/users/{id}/games | Paginated ranked results. |
| GET /api/games/{id} | Match and saved world for a participant. |
| GET /api/leaderboard, /api/leaderboard/friends, /api/leaderboard/weekly | SQL rankings. sort accepts score, wins, experience or rescues. Weekly uses the trailing seven days. |
| GET /api/friends | Accepted friends and incoming/outgoing requests. |
| POST /api/friends/request | username of the intended recipient. |
| POST /api/friends/accept, /api/friends/reject | id of a pending request addressed to the signed-in player. |
| DELETE /api/friends/{id} | Remove a relationship belonging to the caller. |
| POST /api/friends/invite, GET /api/friends/invites | Send a room code to an accepted friend using code and playerId. List current invitations in the recipient's profile. |
| GET, POST /api/profile | Guest-compatible settings, recent history and solo lobby operations. |
| POST /api/coop | create or join with name and character, plus code for joining. manualStart=true creates the ready/start lobby used by the UI. Commands use code and the player's cookie. |
| POST /api/solo/action | open with lobby match id, name and character. Send sync, interact, throw, storm or end with id. The running flag indicates whether solo play is paused. |
| POST /api/solo | Compatibility for older checkpoint saves. Creation of new checkpoint-mode matches is disabled by default. |
| GET, POST, DELETE /api/admin | Existing moderation operations. POST users accepts offset. POST block accepts playerId and boolean blocked. |

History and leaderboards accept limit (1–100, default 25) and offset (default 0). A perfect readiness score of 3 is a successful rescue. Ranked results award 10 XP for completion, 10 per readiness point and 10 for the personal objective. Each newly unlocked definition also pays its configured reward once. Every 100 XP earns a level. Hiding recent history preserves ranked results. Pre-upgrade history remains available in the profile. Competitive totals begin with the server-verified results ledger.

## Realtime protocol

Connect Socket.IO on the same origin with auth.code and the browser cookie. The handshake checks active membership and joins the match UUID room. Each command checks membership again. The initial game:state contains the player's private carried item, world, own position and visible partner information. The client retains a pending interaction until its acknowledgement. Use a UUID actionId for retryable mutations.

game:action accepts sync, interact, throw, storm, ready, start and leave. Position has numeric x, y and z. Throw also needs facing. Specific event aliases include player:move, player:interact, player:ready, player:leave, item:pickup, bridge:repair and power:select. A specific interaction can include target, which must match the nearby item or receiver. Supply an acknowledgement callback. A successful command returns a personalized view, and leave returns ok. Errors include status and error. Observers receive room:updated, game:event, item:updated and player presence/movement notifications. Peers receive a fresh personalized game:state after gameplay mutations. Revision numbers let clients discard a late reply from an earlier turn. game:started and game:finished describe phase transitions.

The current deployment uses one Socket.IO process. The PostgreSQL match lock serializes simultaneous actions. A client can reconnect to a restarted process and recover by room code and cookie. Sockets accept at most 12 commands per second and 8 KiB per message. Movement uses a horizontal distance budget with a short lag allowance. The renderer continues doing local collision physics. Multi-instance push delivery would require a shared Socket.IO adapter.

## Administration and checks

Generate the optional administration key using the command in README.md. To grant a registered user cookie-based API administration, run the following parameterized statement through a privileged database connection after verifying the account. Public registration always creates an ordinary account.

```sql
UPDATE accounts SET is_admin = true WHERE player_id = $1;
```

The existing /admin form uses the server key. Administrative mutations are recorded in admin_log. Operational failures go to the process log. External log aggregation, TLS, backups and production credentials require deployment configuration.

```sh
npm run lint
npm run typecheck
npm test
npm run test:browser
```

The browser runner builds the production application and requires Chrome. Desktop tests exercise the 3D renderer. The touch project uses a mobile viewport and emulated touch input. Production internet latency, sustained concurrency, multi-instance routing and container startup require separate infrastructure verification.

The inventory follows the original one-item carry rule. The persisted member and the world snapshot record who holds each item and whether it has been installed or delivered. The game has no account-wide inventory economy. A room's host is its earliest active member. Match membership and the shared row lock enforce the two-player limit.

## Verification on December 9, 2026

The final Node suite passed all 42 tests. Playwright passed 18 checks in Chrome, with six project-specific cases skipped on the other device configuration. Checks included two clients competing for the same pickup, an unsolicited state update to the peer, reconnect, restart recovery of a session and finished result, solo completion, profile load retry and touch controls in the 3D scene.

Lint, TypeScript checking and the production build passed. All eleven migrations ran on an isolated PostgreSQL 18 cluster. Reapplying them reported no pending changes. Prisma validation, client generation and repeatable seeding succeeded. The development server returned the co-op page, guest profile and expected unauthorized response for an anonymous account lookup. The Compose YAML parsed successfully. Docker was unavailable on the verification host, so container execution and public deployment remain unverified.

## Files in this upgrade

### Created

```text
.dockerignore
Dockerfile
db/migrations/004_accounts.sql
db/migrations/005_progress.sql
db/migrations/006_game_events.sql
db/migrations/007_room_lobby.sql
db/migrations/008_solo_authority.sql
db/migrations/009_ranked_results.sql
db/migrations/010_administrators.sql
db/migrations/011_achievement_rewards.sql
docker-compose.yml
docs/BACKEND.md
prisma/schema.prisma
scripts/seed.mjs
server.ts
src/app/api/[...path]/route.ts
src/app/api/auth/[operation]/route.ts
src/app/api/solo/action/route.ts
src/components/AccountPanel.tsx
src/game/SoloGame.tsx
src/lib/accounts.ts
src/lib/action-id.ts
src/lib/community.ts
src/lib/coop-request.ts
src/lib/game-turn.ts
src/lib/json-body.ts
tests/accounts.test.mjs
tests/authoritative-solo.test.mjs
tests/browser/account.spec.ts
tests/browser/authoritative-solo.spec.ts
tests/browser/network.spec.ts
tests/browser/restart.spec.ts
tests/browser/touch-game.spec.ts
```

### Modified

```text
.env.example
README.md
docs/DEMO.md
docs/GAME.md
package-lock.json
package.json
playwright.config.ts
scripts/test-browser.mjs
src/app/api/admin/route.ts
src/app/api/coop/route.ts
src/app/api/profile/route.ts
src/app/coop/page.tsx
src/app/lobby/page.tsx
src/app/profile/page.tsx
src/game/Game.tsx
src/lib/coop-server.ts
src/lib/coop-types.ts
src/lib/game-route.ts
src/lib/game-storage.ts
src/lib/profile-server.ts
src/lib/solo-server.ts
tests/browser/coop-admin.spec.ts
tests/browser/lobby.spec.ts
tests/coop.test.mjs
tests/database-fixture.mjs
tests/game-api.mjs
```
