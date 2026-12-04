# Architecture

## System Overview

Homebase follows a standard Next.js App Router architecture with server-rendered pages, REST API routes for data mutations, and a React client for the interactive UI. Authentication is handled via JWT tokens stored in HTTP-only cookies.

```
┌─────────────────────────────────────────────────────────────────┐
│  Browser (React Client)                                         │
│                                                                 │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────────────────┐ │
│  │  Dashboard   │  │ Admin Panel  │  │  SearchModal          │ │
│  │  (Links)     │  │ (CRUD Tabs)  │  │  (Cmd+K)              │ │
│  └──────┬───────┘  └──────┬───────┘  └───────────┬───────────┘ │
│         │                 │                       │             │
│         │  fetch          │  fetch                │  fetch      │
│         └─────────────────┴───────────────────────┘             │
└───────────────────────────────┬─────────────────────────────────┘
                                │ HTTP + JWT Cookie
┌───────────────────────────────▼─────────────────────────────────┐
│  Next.js Server                                                 │
│                                                                 │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  Middleware (proxy.ts)                                     │   │
│  │  Pages: verify JWT cookie → redirect to /admin/login      │   │
│  │  API: refuse a mutation whose Origin is not this host     │   │
│  └──────────────────────────┬───────────────────────────────┘   │
│                              │                                   │
│  ┌──────────────────────────▼───────────────────────────────┐   │
│  │  API Routes (/api/*)                                      │   │
│  │                                                           │   │
│  │  /api/auth/*            Login, logout, me, change-password│   │
│  │  /api/categories        CRUD + reorder                    │   │
│  │  /api/links             CRUD + reorder                    │   │
│  │  /api/users             CRUD (admin only)                 │   │
│  │  /api/settings          Read/update per-user settings     │   │
│  │  /api/health            Single, batch + streamed checks   │   │
│  │  /api/icons             Fuzzy icon search (CDN metadata)  │   │
│  │  /api/favicon           Favicon proxy + extraction        │   │
│  │  /api/upload            Custom icon image upload          │   │
│  │  /api/export, /api/import   Data transfer (JSON)          │   │
│  └────────────────────────┬─────────────────────────────────┘   │
│                           │                                     │
│  ┌────────────────────────▼─────────────────────────────────┐   │
│  │  Repository Layer (lib/repositories/*)                    │   │
│  │                                                           │   │
│  │  users.ts  categories.ts  links.ts  settings.ts           │   │
│  └────────────────────────┬─────────────────────────────────┘   │
│                           │                                     │
│  ┌────────────────────────▼───────────┐  ┌──────────────────┐  │
│  │  better-sqlite3                    │  │  File System     │  │
│  │  (lib/db.ts — schema + migrations) │  │  (public/uploads)│  │
│  └────────────────────────┬───────────┘  └────────┬─────────┘  │
│                           │                       │             │
│                    ┌──────▼──────┐         ┌──────▼──────┐     │
│                    │  SQLite DB  │         │  /uploads   │     │
│                    │  (WAL mode) │         │  (on disk)  │     │
│                    └─────────────┘         └─────────────┘     │
└─────────────────────────────────────────────────────────────────┘
```

## Request Flow

### Authentication (Login)

```
Client                          Server
  │                               │
  │  POST /api/auth/login         │
  │  { email, password }          │
  ├──────────────────────────────►│
  │                               ├── Look up user by email
  │                               ├── Verify password (scrypt, timing-safe)
  │                               ├── Create JWT { userId, role } (30d TTL)
  │                               ├── Set HTTP-only cookie (homebase_session)
  │  200 { ok: true }             │
  │◄──────────────────────────────┤
```

### Loading the Dashboard

```
Client                          Server
  │                               │
  │  GET / (with cookie)          │
  ├──────────────────────────────►│
  │                               ├── Middleware: verify JWT from cookie
  │                               ├── Server component: fetch categories + links
  │                               ├── Server component: fetch health check interval
  │                               ├── Server component: fetch search shortcut
  │  200 (rendered HTML)          │
  │◄──────────────────────────────┤
  │                               │
  │  GET  /api/health/links       │
  │  (one request per round)      │
  ├──────────────────────────────►│
  │                               ├── Decide the network (LAN / away)
  │                               ├── HEAD every url + url_alt of the
  │                               │   caller's links, in parallel
  │  {"network":"lan"}            │   (1.75s an attempt, one retry,
  │  {"url":…,"status":"up"} …    │    3.5s at most per url)
  │◄──────────────────────────────┤
  │  one NDJSON line per url, the │
  │  moment its check answers     │
  │                               │
  │  (repeats on interval)        │
```

### Creating a Link

```
Client                          Server
  │                               │
  │  POST /api/links              │
  │  { name, url, icon_type,      │
  │    icon_value, category_id }  │
  ├──────────────────────────────►│
  │                               ├── Verify JWT from cookie
  │                               ├── Validate input fields
  │                               ├── Insert link (scoped to user_id)
  │  201 { link }                 │
  │◄──────────────────────────────┤
```

### Drag-and-Drop Reorder

```
Client                          Server
  │                               │
  │  (user drags link to          │
  │   new position)               │
  │                               │
  │  PUT /api/links/{id}          │
  │  { sort_order: 2,             │
  │    category_id: 5 }           │
  ├──────────────────────────────►│
  │                               ├── Verify JWT from cookie
  │                               ├── Update sort_order and category_id
  │  200 { updated link }         │
  │◄──────────────────────────────┤
```

### Icon Upload

```
Client                          Server
  │                               │
  │  POST /api/upload             │
  │  (FormData: file)             │
  ├──────────────────────────────►│
  │                               ├── Verify JWT from cookie
  │                               ├── Validate file (≤ 2 MB, allowed type)
  │                               ├── Generate UUID filename
  │                               ├── Write to /public/uploads/
  │  200 { path: "/uploads/..." } │
  │◄──────────────────────────────┤
```

## Key Design Decisions

### JWT Authentication with HTTP-Only Cookies

Sessions are managed via JWT tokens stored in HTTP-only cookies rather than server-side sessions. This eliminates the need for a sessions table and simplifies horizontal scaling. The `homebase_session` cookie is set with `SameSite=lax` for CSRF protection. Tokens expire after 30 days.

### SQLite with WAL Mode

SQLite was chosen over PostgreSQL or MySQL because:

- No separate database server to manage (ideal for NAS deployment).
- Single-file database that's easy to back up.
- WAL mode enables concurrent reads without blocking.
- Foreign keys are explicitly enabled (`PRAGMA foreign_keys = ON`).

### Standalone Next.js Build

The `output: "standalone"` configuration produces a minimal production build that includes only the files needed to run the server. This is essential for the Docker image — it avoids shipping the full `node_modules` directory. Native modules (better-sqlite3) are built during the Docker image creation.

### Multi-User Data Isolation

All data-bearing tables (`categories`, `links`, `settings`) include a `user_id` foreign key. Every repository function takes the authenticated `userId` and scopes all queries accordingly. Users never see each other's data, even at the API level.

### Repository Pattern

All database queries are isolated in `lib/repositories/` with one file per entity. API route handlers call these functions rather than writing SQL directly. This keeps route handlers thin and makes queries independently testable.

### Middleware-Based Route Protection

The `proxy.ts` middleware intercepts every request to `/` and `/admin/*`, verifying the JWT cookie before allowing access. Public paths (`/admin/login`, `/api/auth/login`) are explicitly whitelisted. This centralizes authentication enforcement rather than checking in each route handler.

### Health Check Architecture

Two questions are answered separately, so the dashboard behaves the same on the home LAN and away over Tailscale:

- **Does the service run?** The server checks every `url` and `url_alt` of the caller's links (`GET /api/health/links`), from where the services run. A browser cannot do this itself: from the https dashboard it may not request `http://` addresses (mixed content, local-network prompts), and a `no-cors` probe cannot read the status. The service shows online when either url answers. What counts as an answer, and the time each url gets, are in [api.md](api.md#health-checks); the browser marks whatever has not reported after 5 s as down.
- **Which url opens?** Decided from where the browser is (`lib/clientNetwork.ts`), as the dashboard renders and again with each round of the feed: a LAN address in the page's host, a private forwarded client IP, or a client IP equal to the public address the dashboard's own domain resolves to (hairpin NAT) mean the LAN, and the card opens `url`. Anything else is away, and it opens `url_alt` when there is one. `lib/resolveLink.ts` holds both rules for the cards and the search.

Polling is configurable per user (10s/30s/60s/never) and pauses when the browser tab is hidden (Visibility API), resuming on focus.

### Icon System

Links support three icon sources: `builtin` (3000+ icons from the Dashboard Icons CDN, searched via fuzzy match), `upload` (user-uploaded images stored in `/public/uploads/`), and `url` (external image URLs). A fallback chain resolves to the site's favicon if no icon is explicitly set.

## Module Dependency Graph

```
lib/types.ts ◄── lib/repositories/*.ts (use type interfaces)
     ▲
     │
     ├── components/*.tsx (import types, constants, avatar options)
     │
lib/auth.ts (JWT creation/verification)
     ▲
     │
     ├── proxy.ts (middleware — verifies session)
     ├── lib/apiAuth.ts (per-request auth check)
     │
lib/password.ts (scrypt hash/verify)
     ▲
     │
     ├── app/api/auth/*/handler.ts (login, change-password)
     ├── app/api/users/handler.ts (create/update user)
     │
lib/db.ts ◄── lib/repositories/*.ts (all query modules)
     ▲
     │
     └── app/api/*/route.ts (API routes get db instance)

components/HealthCheckContext.tsx ◄── app/page.tsx, app/admin/page.tsx (wrap the links)
                                 ◄── components/LinkCard.tsx, SearchModal.tsx (via lib/resolveLink.ts)
```

## File Organization Conventions

| Directory              | Convention                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `app/api/`             | One directory per resource, each with a `route.ts` and `handler.ts`                 |
| `app/admin/`           | Admin panel page and login page                                                     |
| `components/`          | One component per file, named after the component                                   |
| `lib/repositories/`    | Database query functions, one file per entity                                       |
| `lib/`                 | Shared types, auth, password, database connection                                   |
| `public/uploads/`      | User-uploaded icon images (UUID filenames, git-ignored)                              |
| `docs/`                | Project documentation                                                               |
