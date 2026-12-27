# REST API Reference

Every endpoint that TOLVYN exposes.

---

## Overview

| Concern | Value |
|---|---|
| Management API base | `https://api.tolvyn.io` |
| Proxy base | `https://proxy.tolvyn.io/v1/proxy/{provider}/` (`openai`, `anthropic`, `google`, `deepseek`) |
| Content type | `application/json` (unless noted) |
| Client auth | `Authorization: Bearer <JWT>` from `POST /v1/auth/login` |
| Operator auth | `Authorization: Bearer <TOLVYN_OPERATOR_TOKEN>` on `/v1/operator/*` |
| Public endpoints | `GET /health`, `GET /v1/public/cost-index` — no auth |
| Error format | `{"error":"<code>","message":"<human-readable description>"}` |
| Ids | Every id is a UUID. An `{id}` in a path that is not one is `404 not_found`, answered before the token is read (`DELETE /v1/kill/{id}` answers its own error, below). An id in the body that is not one is `400 invalid_id`, unless the endpoint names its own error (`400 invalid_team_id`) |
| Timestamps | RFC 3339 UTC (`2026-05-17T15:51:38Z`) |
| Pagination | `?limit=<n>&offset=<n>` on list endpoints; defaults vary |
| Date filters | `?from=2026-04-01&to=2026-05-01` on usage/ledger/audit endpoints |
| Money | All cost values dual-encoded as `cost_microdollars` (int64) and `cost_usd` (string, fixed-precision) |

JWTs expire after 24 hours. Use `POST /v1/auth/refresh` with a valid (non-expired) token to issue a new one without re-prompting credentials.

---

## Health

### `GET /health`

No auth. Returns service status and database reachability. Used by load balancers and uptime monitoring.

```bash
curl https://api.tolvyn.io/health
```

```json
{"status":"ok","db":"ok","version":"1.0.0","timestamp":"2026-05-17T15:52:39Z"}
```

Returns `503 Service Unavailable` with `{"status":"degraded","db":"error"}` when the database is unreachable.

---

## Authentication

### `POST /v1/auth/signup`

No auth. Creates a tenant on the `free` plan and returns a JWT. Rate-limited per IP.

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | string | yes | Display name |
| `email` | string | yes | Must match `^[^@\s]+@[^@\s]+\.[^@\s]+$` |
| `password` | string | yes | Minimum 8 characters |
| `accept_terms` | boolean | yes | `true`: you accept the [Terms of Service](https://tolvyn.io/terms). TOLVYN records the version and the time |
| `terms_version` | string | yes | The version of the Terms you accept: the "Last updated" date on the Terms page, `2026-03-24` |

```bash
curl -X POST https://api.tolvyn.io/v1/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"name":"Alice","email":"alice@acme.com","password":"hunter2hunter2","accept_terms":true,"terms_version":"2026-03-24"}'
```

```json
{
  "tenant_id": "9f8d6a4e-2c33-4b1e-a3f0-21d8f2c4b5c1",
  "email": "alice@acme.com",
  "plan_tier": "free",
  "token": "eyJhbGciOiJIUzI1NiIsInR..."
}
```

Errors: `400 invalid_email`, `400 password_too_short`, `400 email_taken`, `400 terms_not_accepted`, `400 terms_version_changed` (the Terms changed since you read them: read them again and send the current version), `429 rate_limited`.

Accepting an invitation (`POST /v1/auth/accept-invite`) takes the same `accept_terms` and `terms_version`.

### `POST /v1/auth/login`

No auth. Returns a JWT on success. Rate-limited per IP.

| Field | Type | Required |
|---|---|---|
| `email` | string | yes |
| `password` | string | yes |

```bash
curl -X POST https://api.tolvyn.io/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"alice@acme.com","password":"hunter2hunter2"}'
```

```json
{
  "tenant_id": "9f8d6a4e-2c33-4b1e-a3f0-21d8f2c4b5c1",
  "email": "alice@acme.com",
  "plan_tier": "free",
  "token": "eyJhbGciOiJIUzI1NiIsInR...",
  "expires_at": "2026-05-18T15:52:39Z"
}
```

Errors: `401 invalid_credentials` (also returned when the email is not registered, to resist enumeration), `429 rate_limited`.

### `POST /v1/auth/refresh`

Requires JWT. Issues a fresh JWT for the same tenant.

```bash
curl -X POST https://api.tolvyn.io/v1/auth/refresh \
  -H "Authorization: Bearer <jwt>"
```

```json
{"token":"eyJhbGciOiJIUzI1NiIsInR...","expires_at":"2026-05-18T15:52:39Z"}
```

### `POST /v1/auth/logout`

Requires JWT. Revokes the calling JWT's JTI server-side so it cannot be reused before expiry.

```bash
curl -X POST https://api.tolvyn.io/v1/auth/logout \
  -H "Authorization: Bearer <jwt>"
```

```json
{"message":"logged out"}
```

### `POST /v1/auth/forgot-password`

No auth. Sends a reset link if the email is registered. **Always** returns `200` to avoid leaking which addresses exist. Rate-limited per IP.

| Field | Type | Required |
|---|---|---|
| `email` | string | yes |

```bash
curl -X POST https://api.tolvyn.io/v1/auth/forgot-password \
  -H "Content-Type: application/json" \
  -d '{"email":"alice@acme.com"}'
```

```json
{"message":"If that email is registered, you will receive a reset link shortly."}
```

### `POST /v1/auth/reset-password`

No auth. Consumes a token from the forgot-password email and sets a new password.

| Field | Type | Required |
|---|---|---|
| `token` | string | yes — 64-hex string from the reset email |
| `password` | string | yes — minimum 8 chars |

```bash
curl -X POST https://api.tolvyn.io/v1/auth/reset-password \
  -H "Content-Type: application/json" \
  -d '{"token":"<hex token>","password":"newpassword123"}'
```

```json
{"message":"Password reset successfully"}
```

Errors: `400 invalid_token`, `400 token_expired`.

---

## Account

All require JWT.

### `GET /v1/account`

Returns the authenticated tenant, including subscription summary. `slack_webhook_url` is masked (first 40 chars + `...`).

```bash
curl https://api.tolvyn.io/v1/account -H "Authorization: Bearer <jwt>"
```

```json
{
  "tenant_id": "9f8d6a4e-2c33-4b1e-a3f0-21d8f2c4b5c1",
  "name": "Alice",
  "email": "alice@acme.com",
  "plan_tier": "free",
  "status": "active",
  "created_at": "2026-05-01T12:00:00Z",
  "updated_at": "2026-05-17T15:52:39Z",
  "digest_enabled": true,
  "data_share_enabled": false,
  "subscription": {
    "plan_tier": "free",
    "included_requests": 10000,
    "status": "active",
    "current_period_start": "2026-05-01T12:00:00Z",
    "current_period_end": null
  }
}
```

### `PUT /v1/account`

Updates name, weekly-digest preference, and/or password.

| Field | Type | Notes |
|---|---|---|
| `name` | string | Optional |
| `digest_enabled` | bool (nullable) | Optional |
| `current_password` | string | Required if `new_password` is set |
| `new_password` | string | Minimum 8 chars |

```bash
curl -X PUT https://api.tolvyn.io/v1/account \
  -H "Authorization: Bearer <jwt>" \
  -H "Content-Type: application/json" \
  -d '{"name":"Alice K."}'
```

### `DELETE /v1/account`

Soft-deletes the tenant (`status = 'cancelled'`) and revokes the calling JWT. Tenant data is retained for audit but the account cannot log in.

### `POST /v1/account/transfer-ownership`

Owner only. Makes an active admin of this account the owner; you become an admin. Both of you are signed out and
receive an email, and the audit trail records `account.ownership_transferred`.

| Field | Type | Required | Description |
|---|---|---|---|
| `user_id` | string | yes | The admin's id, from `GET /v1/users` |
| `password` | string | yes | Your own password |

Errors: `400 invalid_id`, `400 self_target`, `400 password_required`, `401 invalid_credentials`, `403` (not the owner),
`404 not_found` (no such member on this account), `409 target_not_admin` (make them an admin first),
`409 target_not_active`, `429 rate_limited` (too many wrong passwords).

### `PUT /v1/account/integrations/slack`

| Field | Type | Required |
|---|---|---|
| `webhook_url` | string | yes — must start with `https://hooks.slack.com/` |

### `DELETE /v1/account/integrations/slack`

Removes the Slack webhook from `settings`.

### `PUT /v1/account/settings/data-share`

Turn contribution of anonymized aggregate metadata to the public AI Cost Index on or off. **It is off by default** — a tenant who has never called this is not contributing. Admin or owner (`403 insufficient_role` otherwise).

| Field | Type | Required |
|---|---|---|
| `enabled` | bool | yes |

### `PUT /v1/account/settings`

Alias of `PUT /v1/account` for spec compatibility.

---

## Provider keys

All require JWT. Provider keys are AES-256-GCM encrypted server-side with a tenant-scoped DEK. Plaintext keys are never returned after creation.

These endpoints are the short form of [Connections](#connections): they read and write the **default connection for every environment** of one provider. With more than one connection for a provider, use the Connections endpoints.

### `POST /v1/provider-keys`

Stores the key on the provider's default connection, for every environment. If that connection exists, its key is replaced: the connection keeps its id, its version goes up by one, and it is turned back on if it was off. If the provider has exactly one connection, that one is updated. If it has none, a connection named `default` is created. If it has several and none is the default for every environment, the request is refused with `409 several_connections`: choose the connection on the Connections page, or call `PATCH /v1/connections/{id}`.

| Field | Type | Required | Description |
|---|---|---|---|
| `provider` | string | yes | `openai`, `anthropic`, `google` or `deepseek` |
| `key` | string | yes | Provider API key (`sk-...`, `sk-ant-...`, `AQ....` or `AIza...`) |

```bash
curl -X POST https://api.tolvyn.io/v1/provider-keys \
  -H "Authorization: Bearer <jwt>" \
  -H "Content-Type: application/json" \
  -d '{"provider":"openai","key":"sk-proj-..."}'
```

```json
{"id":"5a7c1f3d-8b22-4e9f-b1c4-2a8d6e3c4f5a","provider":"openai"}
```

### `GET /v1/provider-keys`

Lists configured provider keys without revealing key material.

```json
[
  {
    "id": "5a7c1f3d-8b22-4e9f-b1c4-2a8d6e3c4f5a",
    "provider": "openai",
    "key_version": 1,
    "last_rotated_at": null,
    "created_at": "2026-05-17T14:00:00Z"
  }
]
```

### `DELETE /v1/provider-keys/{id}`

Turns the connection off (it is not deleted, so the requests it served keep saying which account paid). Returns `200` with `{"status":"deleted"}`.

---

## Connections

All require JWT; creating and changing require the `admin` or `owner` role. A **connection** is one account on one provider: the key TOLVYN calls it with (encrypted, never returned), its name, which environment's API keys it serves by default, and whether it is on. An account can keep **several connections for one provider**, told apart by name.

**Which connection serves a request.** For each provider, an API key uses:
1. the connection it is bound to (`PUT /v1/api-keys/{id}/connections`), if any. A bound connection that is off or gone is refused, never replaced;
2. otherwise, the default connection for the key's environment (`production`, `development` or `test`);
3. otherwise, the default connection for every environment.

Each provider has at most one active default per environment, and one for every environment.

**How many.** Per provider: Free 3, Starter 10, Growth 25, Scale 50, Enterprise 50 unless we set a different number for your account. Connections that are off count; an end customer's own connections do not. At your plan's limit, creating another is refused with `402 connection_limit`. If a limit has been set for your account, reaching it is refused with `409 connection_custom_limit`: write to us with the number you need.

### `GET /v1/connections`

Lists every connection, without key material.

```json
[
  {
    "id": "5a7c1f3d-8b22-4e9f-b1c4-2a8d6e3c4f5a",
    "provider": "openai",
    "label": "default",
    "owner_type": "tenant",
    "environment": null,
    "account_ref": null,
    "is_default": true,
    "status": "active",
    "has_key": true,
    "key_version": 2,
    "last_rotated_at": "2026-11-11T09:00:00Z",
    "last_used_at": "2026-11-11T09:05:00Z",
    "verified_at": null,
    "last_error": null,
    "bound_keys": 0,
    "created_at": "2026-11-09T07:35:00Z"
  }
]
```

`environment: null` means every environment.

For a custom gateway, `query_param_names` lists its query parameters' names, sorted. Their values are never shown
back, as a key never is. `base_url` is shown without a user name, a password or a query string;
`base_url_redacted: true` means the stored base URL carried one of them.

### `POST /v1/connections`

| Field | Type | Required | Description |
|---|---|---|---|
| `provider` | string | yes | `openai`, `anthropic`, `google`, `deepseek` or `custom` |
| `key` | string | yes, except for a custom gateway that needs none | The provider key |
| `label` | string | no | The name, unique per provider (default `default`). The same name twice is `409 label_exists` |
| `environment` | string | no | `production`, `development`, `test`, or `all` (default) |
| `is_default` | boolean | no | Make it the default for its environment (default `true`). Another active default for the same environment is `409 default_exists` |
| `account_ref` | string | no | Your own note: which provider account this is |

A custom gateway also takes `base_url` (https), `auth_mode` (`bearer`, `header` or `none`), `auth_header`, `path_prefix`, `query_params`, and either `prices_as` (`openai`, `anthropic`, `google` or `deepseek`: whose catalogue prices its models) or `unpriced_by_design: true`.

`query_params` holds at most 20 parameters, each with a name of 1-100 bytes and a value of at most 512 bytes, with no
control characters; otherwise `400 invalid_query_params`. Its values are never shown back, only their names: to change
one, send the whole set again. A `base_url` that carries a user name or password is refused with
`400 base_url_has_credentials` (put the credential in `key`, which TOLVYN stores encrypted), and one that carries a
query string with `400 base_url_has_query_params`, which names each parameter to move to `query_params`. A change to a
connection whose stored base URL carries either is refused the same way until the base URL is corrected. Never put a
credential in `path_prefix`.

Text fields hold no control characters: `account_ref` at most 200 characters (`400 invalid_account_ref`),
`path_prefix` starting with `/` (`400 invalid_path_prefix`), `key` (`400 invalid_key`), and `auth_header` a header
name of 1-100 letters, digits or ``!#$%&'*+-.^_`|~`` (`400 invalid_auth_header`).

**Headers TOLVYN never forwards.** No provider or gateway receives these from your request:
your TOLVYN key; `Cookie` and `Proxy-Authorization`; the address headers `Forwarded`,
`X-Forwarded-*`, `X-Real-IP`, `True-Client-IP`, `CF-*` and `CDN-Loop`; and every `X-Tolvyn-*` header. A gateway
that logged `X-Forwarded-For` from TOLVYN's calls no longer receives it.

```bash
curl -X POST https://api.tolvyn.io/v1/connections \
  -H "Authorization: Bearer <jwt>" \
  -H "Content-Type: application/json" \
  -d '{"provider":"openai","label":"eu-account","key":"sk-proj-...","environment":"production","is_default":false}'
```

### `PATCH /v1/connections/{id}`

Changes any field above except `provider`. Sending `key` replaces the key: the connection keeps its id and its version goes up by one. Sending `"is_default": true` on an active connection makes it the default for its environment **in place of the previous one**, in one step, so the environment is never left without a default.

### `POST /v1/connections/{id}/disable` and `/enable`

Turn a connection off and on. A connection is never deleted. While it is off, API keys bound to it are refused for that provider.

### `POST /v1/connections/{id}/verify`

Calls the provider's model list with the connection's key and records the result (`verified_at`, or `last_error` with anything key-shaped removed).

---

## Teams

All require JWT.

### `POST /v1/teams`

| Field | Type | Required |
|---|---|---|
| `name` | string | yes |
| `slug` | string | no — auto-derived if omitted |

### `GET /v1/teams`

```json
[
  {
    "id": "b3e2c8a4-1f6d-4a8c-9e0f-7d1c4b2a3e5f",
    "name": "Backend",
    "slug": "backend",
    "created_at": "2026-05-17T14:00:00Z"
  }
]
```

### `GET /v1/teams/{id}`

Returns one team.

### `PUT /v1/teams/{id}`

Updates `name` and/or `slug`.

### `DELETE /v1/teams/{id}`

Returns `204 No Content`.

---

## API keys

All require JWT.

### `POST /v1/api-keys`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | string | yes | Human label |
| `environment` | string | no | `production` (default), `development` or `test`: a `production` key starts `tlv_live_`, the other two `tlv_test_`. Anything else is `400 invalid_environment` |
| `team_id` | string | no | Scope the key to a team. It must be one of this account's teams; otherwise `400 invalid_team_id` |
| `service_name` | string | no | Scope the key to a service |
| `agent_id` | string | no | The agent every request made with this key is recorded under (1-100 characters). **Fixed for the key's life**: to change it, create a new key and revoke this one |
| `expires_at` | string | no | When the key stops working, RFC 3339 (for example `2027-01-31T00:00:00Z`): at least an hour and at most three years ahead. Omit it for a key that does not expire. After it passes, TOLVYN answers the key with `401 api_key_expired` |

```bash
curl -X POST https://api.tolvyn.io/v1/api-keys \
  -H "Authorization: Bearer <jwt>" \
  -H "Content-Type: application/json" \
  -d '{"name":"backend-prod","environment":"production"}'
```

```json
{
  "id": "c4d8e2f1-5b3a-4c7e-8f9d-1a2b3c4d5e6f",
  "key": "tlv_live_aB3xK9mP2vQ8nF4hR7sT1uW5yE6dC0gJ",
  "prefix": "tlv_live_aB3x",
  "name": "backend-prod",
  "environment": "production"
}
```

The full `key` is shown **once**. The server stores `prefix` and a hash; recovery is not possible.

Creating a key needs the admin or owner role (`403 insufficient_role` otherwise). Each account can create 10 keys a minute; the next is answered `429 rate_limited` with a `Retry-After` header in seconds.

### `GET /v1/api-keys`

Lists keys without revealing key material.

```json
[
  {
    "id": "c4d8e2f1-5b3a-4c7e-8f9d-1a2b3c4d5e6f",
    "key_prefix": "tlv_live_aB3x",
    "name": "backend-prod",
    "environment": "production",
    "last_used_at": "2026-05-17T15:50:00Z",
    "expires_at": null,
    "revoked_at": null,
    "created_at": "2026-05-17T14:00:00Z",
    "team_id": null,
    "agent_id": "support-bot",
    "connection_map": {"openai": "5a7c1f3d-8b22-4e9f-b1c4-2a8d6e3c4f5a"}
  }
]
```

`agent_id` is `null` for a key with no agent. `connection_map` lists the providers the key is bound to; every other provider uses the default connection for the key's environment. `expires_at` is `null` for a key that does not expire. A key past its `expires_at` reads **Expired** in the Status
column of the API Keys page, and every request made with it is answered `401 api_key_expired` ("This TOLVYN key
expired at 2027-01-31T00:00:00Z. Create a new key."). `last_used_at` is when the key last authenticated a request, updated at most once a minute; `null` if it has never been used.

### `PUT /v1/api-keys/{id}/connections`

Binds the key to one connection for one provider, or removes the binding.

```json
{"provider": "openai", "connection_id": "5a7c1f3d-8b22-4e9f-b1c4-2a8d6e3c4f5a"}
```

`"connection_id": null` removes the binding. A connection that is off cannot be bound.

### `DELETE /v1/api-keys/{id}`

Revokes the key (sets `revoked_at`). Returns `204 No Content`.

---

## Budgets

All require JWT.

### `POST /v1/budgets`

| Field | Type | Required | Description |
|---|---|---|---|
| `scope_type` | string | no | `organization` (default), `team`, `service`, or `agent` — the scopes the budget resolver enforces |
| `scope_id` | string (uuid, nullable) | when `scope_type=team` | The team's id. **Ignored for `service` and `agent`** — pass the name instead. NULL for `organization` |
| `service_name` | string | when `scope_type=service` | The service name, exactly as your requests send it in `X-Tolvyn-Service`. TOLVYN derives the stored UUID from it; omitting it returns `400 service_name_required` |
| `agent_name` | string | when `scope_type=agent` | The agent name, exactly as your requests send it in `X-Tolvyn-Agent`. Same derivation; omitting it returns `400 agent_name_required` |
| `amount_usd` | number | yes | Must be > 0 |
| `period` | string | no | `daily`, `weekly`, or `monthly` (default) |
| `mode` | string | no | `soft` (default — alert only), `hard` (block at the proxy), or `approval` (block at the cap but record a pending approval an admin can grant) |

```bash
curl -X POST https://api.tolvyn.io/v1/budgets \
  -H "Authorization: Bearer <jwt>" \
  -H "Content-Type: application/json" \
  -d '{"scope_type":"team","scope_id":"b3e2c8a4-1f6d-4a8c-9e0f-7d1c4b2a3e5f","amount_usd":1000,"period":"monthly","mode":"hard"}'
```

```json
{
  "id": "e5f8a1b2-3c4d-5e6f-7a8b-9c0d1e2f3a4b",
  "scope_type": "team",
  "amount_usd": 1000,
  "period": "monthly",
  "mode": "hard",
  "period_start": "2026-05-01T00:00:00Z",
  "period_end": "2026-06-01T00:00:00Z"
}
```

### `GET /v1/budgets`

Returns all budgets with current spend.

`entered_by_a_person`, when present, is how many of this period's charges a person has [corrected](../features/metering-accuracy.md#correct-the-charge). The spend then holds the amounts they entered.

### `GET /v1/budgets/{id}`

Returns one budget.

### `PUT /v1/budgets/{id}`

Updates `amount_usd`, `mode`, or both. A budget's period cannot be changed: a `period` in the body is ignored. For another period, create a new budget, whose spend starts at zero, and delete this one.

### `DELETE /v1/budgets/{id}`

Returns `204 No Content`.

---

## Budget approvals

For budgets in `approval` mode. When a request hits the cap, the proxy records a **pending approval** (deduplicated to one per budget) and returns 429. An administrator then grants a **bounded** extension or denies it. All require JWT.

### `GET /v1/budget-approvals`

Lists approval requests. Optional `?status=` filter (e.g. `pending`).

```json
{
  "data": [
    {
      "id": "a1b2c3d4-…",
      "budget_id": "e5f8a1b2-…",
      "status": "pending"
    }
  ],
  "total": 1
}
```

Decided rows additionally include `decided_at`, `decided_by`, `extra_microdollars`, `extra_usd`, and `approved_until`.

### `POST /v1/budget-approvals/{id}/approve`

Grants a **bounded** extension — never an open door.

| Field | Type | Required | Description |
|---|---|---|---|
| `extra_usd` | number | yes | Additional spend to allow; must be > 0 |
| `duration_hours` | integer | no | How long the grant lasts. Defaults to **24**; capped at **720** (30 days). The grant expires automatically. |

```bash
curl -X POST https://api.tolvyn.io/v1/budget-approvals/a1b2c3d4-.../approve \
  -H "Authorization: Bearer <jwt>" \
  -H "Content-Type: application/json" \
  -d '{"extra_usd": 250, "duration_hours": 48}'
```

While the grant is active, the budget's effective limit is `amount + active grants`.

### `POST /v1/budget-approvals/{id}/deny`

Denies the request.

```json
{ "status": "denied" }
```

---

## Spend quotas

Alert-tier spend tracking — quotas notify, never block (see [Spend Quotas](../features/spend-quotas.md)). All require JWT.

### `POST /v1/spend-quotas`

| Field | Type | Required | Description |
|---|---|---|---|
| `dimension_type` | string | yes | `model`, `team`, `service`, `end_customer`, or `tenant_total` |
| `dimension_value` | string | when applicable | The model id / team id / service name / end-customer id. Empty for `tenant_total`. |
| `period` | string | yes | `day`, `week`, or `month` |
| `limit_microdollars` | integer | yes | Limit in microdollars (1 USD = 1,000,000 µ$); must be > 0 |
| `alert_thresholds` | array of integers | no | Utilization percentages to alert at (each 1–1000; over-100 allowed) |
| `enabled` | boolean | no | Defaults to `true` |

```bash
curl -X POST https://api.tolvyn.io/v1/spend-quotas \
  -H "Authorization: Bearer <jwt>" \
  -H "Content-Type: application/json" \
  -d '{"dimension_type":"tenant_total","period":"month","limit_microdollars":5000000000,"alert_thresholds":[50,80,100]}'
```

Response includes `id`, `dimension_type`, `period`, `limit_microdollars`, `limit_usd`, `alert_thresholds`, `enabled`, `created_at`, `updated_at`.

### `GET /v1/spend-quotas`

Lists quotas for the tenant.

### `GET /v1/spend-quotas/{id}`

Returns one quota.

### `PUT /v1/spend-quotas/{id}`

Updates `limit_microdollars`, `alert_thresholds`, and/or `enabled`.

### `DELETE /v1/spend-quotas/{id}`

Deletes the quota.

### `GET /v1/spend-quotas/{id}/forecast`

Burn-rate forecast (linear extrapolation — an estimate). Returns `quota`, `consumption`, and a `forecast` object whose `state` is one of `on_track`, `projected_exhaustion`, `over_limit`, or `insufficient_data`. See [Spend Quotas → Burn-rate forecast](../features/spend-quotas.md#burn-rate-forecast) for the full response shape and caveats.

---

## Usage and analytics

All require JWT. All accept `?from=`, `?to=`, `?team_id=`, `?model=`, `?service=` filters (additive).

### `GET /v1/usage/summary`

```json
{
  "total_cost_microdollars": 12500000,
  "total_cost_usd": "12.50",
  "total_requests": 1843,
  "total_errors": 14,
  "total_tokens_input": 215000,
  "total_tokens_output": 38000,
  "total_tokens_cached": 64000,
  "total_tokens_cache_write": 12000,
  "top_models": [
    {"model_id":"gpt-4o","requests":1200,"error_count":9,"cost_microdollars":9800000,"cost_usd":"9.80"}
  ],
  "top_teams": [
    {"team_id":"b3e2c8a4-...","requests":1843,"error_count":14,"cost_microdollars":12500000,"cost_usd":"12.50"}
  ]
}
```

**Tokens read from a provider's cache and tokens written to one are counted beside the input, not in it.**
`total_tokens_cached` holds what was read, and `total_tokens_cache_write` what was written: each has its own price.
What you sent is the three together, and that is what the dashboard shows as Tokens In.

**Two fields appear only when they apply,** here and beside the list of `GET /v1/usage/requests`:

| Field | What it says |
|---|---|
| `spend_unseen` | how many of the requests may cost more at your provider than the total shows: batch submissions, background responses, and calls TOLVYN does not recognise. See [Metering Accuracy](../features/metering-accuracy.md#where-it-currently-under-counts) |
| `advisor_charged` | Claude requests with an advisor or a [fallback model](../features/metering-accuracy.md#claudes-fallbacks-and-refusals) that have no known cost, as `count`, and what your budgets were charged for them, as `ceiling_microdollars` and `ceiling_usd`. See [Metering Accuracy](../features/metering-accuracy.md#claudes-compaction-and-advisor-steps) |

**`requests` counts requests the provider SERVED; `error_count` counts the rest.**
Every usage aggregate reports the pair, and every figure beside them — cost,
tokens, averages — describes the served requests only. A call that reached the
provider and came back an error carries no tokens and usually no cost, so
counting it as served inflated request counts and dragged averages toward zero.

`requests + error_count` is the total number of calls, and it is the figure
`GET /v1/usage/requests` lists row by row with a `status_code` on each. If you
were relying on `requests` to mean "all calls", add `error_count` to it.

A failure here means the **provider** returned a non-2xx. It never means TOLVYN
blocked the call: a budget block is refused before any usage row is written, and
those decisions are reported separately.

The pair appears on every breakdown — `by-model`, `by-team`, `by-service`,
`by-feature`, `by-agent`, `by-key`, `by-user`, `by-end-customer` and both detail
endpoints — including inside nested arrays such as `top_models`, `top_teams`,
`model_breakdown`, `daily_spend` and `top_services`, so the numbers inside one
response always reconcile.

### `GET /v1/usage/requests`

Paginated request log. Accepts `?limit`, `?offset`, `?status`. Returns `?format=csv` as a streaming CSV download; a [read-only member](../features/roles.md) gets `403` `csv_export_restricted` unless an admin has allowed it.

```json
{
  "data": [
    {
      "id": "...",
      "created_at": "2026-05-17T15:48:00Z",
      "provider": "openai",
      "model_id": "gpt-4o-2024-08-06",
      "requested_model": "gpt-4o",
      "model_substituted": false,
      "tokens_input": 120,
      "tokens_output": 35,
      "tokens_cached": 0,
      "tokens_cache_write": 0,
      "cost_microdollars": 8400,
      "cost_usd": "0.0084",
      "latency_total_ms": 412,
      "latency_tolvyn_ms": 6,
      "latency_provider_ms": 380,
      "audio_seconds": null,
      "status_code": 200,
      "team_id": "b3e2c8a4-...",
      "service_name": "summarizer"
    }
  ],
  "total": 1843,
  "limit": 50,
  "offset": 0
}
```

**`model_id` is the model the provider served, and what the request was billed at.** `requested_model` is the model your
request asked for. `model_substituted` is `true` when the provider served a different model from the one requested,
`false` when it served the same model (an alias resolving to its dated version, such as `gpt-4o` to `gpt-4o-2024-08-06`,
is the same model), and `null` when either side is unknown, including on requests recorded before this field existed.
The CSV export carries both, `requested_model` and `model_substituted`, after `agent_id`.

**`status_label` says whose answer a status was.** Every request here reached the provider, so its status is the
provider's: a `429` reads `Provider rate limit (OpenAI)`, a `5xx` `Provider error 503 (Google)`, and any other `4xx`
`Provider refused the call: 400 (Anthropic)`. It is absent below 400. TOLVYN's own refusals (a budget, the plan quota,
an account limit, a kill switch) never reach the provider, are not request rows, and are counted on Events by reason.
The CSV export carries `status_label` after the two latency columns.

**`latency_provider_ms` and `latency_tolvyn_ms` split the time to the provider's first byte.** `latency_provider_ms` runs
from the moment the provider had your whole request until its first response byte: the provider's own time.
`latency_tolvyn_ms` is the rest: TOLVYN's own work before the call, plus opening the connection to the provider and
sending the request. The two add up to the time to the provider's first byte. Both are `null` when they were not
measured, including on requests recorded before these fields existed; `null` is never shown as 0. The CSV export carries
them, `latency_tolvyn_ms` then `latency_provider_ms`, before `status_label`, and the dashboard's Requests page shows
`latency_tolvyn_ms` as **TOLVYN time**, with the split on hover.

**`audio_seconds` is the length of an OpenAI audio upload's recording,** in seconds, when its answer reported no
tokens: the seconds OpenAI reported, or else the recording's own length, read from the file. It is `null` for every
other request. The CSV export carries it too.

**`tokens_cached` and `tokens_cache_write` are beside `tokens_input`, not in it:** the tokens read from a provider's
cache, and those written to one. The detail of one request, `GET /v1/usage/requests/{id}`, carries both too.

**`correctable` is `true` on a call that was cut before its answer, when its charge can still be
[corrected](../features/metering-accuracy.md#correct-the-charge);** it is absent otherwise. `?correctable=true` lists only those, in the CSV too.

The CSV export then carries eleven more columns, its last:

| Column | What it holds |
|---|---|
| `requested_tier` | the service tier the request asked for |
| `served_tier` | the tier the provider says served it, as TOLVYN prices it |
| `provider_tier` | the same, in the provider's own word |
| `provider_request_id` | the provider's id of the request. Quote it to the provider's support |
| `provider_response_id` | the provider's id of its answer; for a batch submission, the batch's id |
| `call_kind` | empty for a model call; otherwise what the call was, such as `batch_submit` or `file`. A call that [only stops spending](../features/kill-switch.md#calls-that-still-pass) is `stop_batch`, `stop_response`, `stop_call` or `stop_live_session` |
| `usage_source` | where the token counts came from: `provider`, `estimated`, `absent` or `free` |
| `notes` | TOLVYN's own marks on the request, as `name=value; name=value`, such as `batch_unmetered=true` |
| `tokens_cache_write` | the tokens written to a provider's cache, beside `tokens_input` and not in it |
| `entered_cost_usd` | the amount a person [entered for a cut call](../features/metering-accuracy.md#correct-the-charge). TOLVYN did not measure it: `cost_usd` stays empty |
| `entered_at` | when they entered it |

Some of the marks in `notes`:

| Mark | What it says |
|---|---|
| `spend_unseen` | the provider accepted a call TOLVYN does not recognise and reported no usage: recorded at $0, and it may cost more at your provider |
| `cache_write_assumed` | how many of a Gemini 4 prompt's tokens are [priced as written to Google's cache](../features/metering-accuracy.md#gemini-4-cache-writes), because the answer did not say |
| `cache_write_reported` | the same, from the answer: the field's name and its number |
| `advisor` | the other models a Claude request consulted, with their tokens and cost, which are in the request's own |
| `fallback` | every model a Claude request with a [fallback](../features/metering-accuracy.md#claudes-fallbacks-and-refusals) ran on, in order, with its tokens and cost, which are in the request's own |
| `refusal_not_billed` | the category of a Claude refusal that Anthropic does not bill: recorded at $0, its tokens kept |
| `priced_as` | the model whose price was used, when a provider serves the request's model with another |
| `stop_passed` | what a call that only stops spending passed: `kill`, `budget` or `kill,budget` |

Any of these columns but `tokens_cache_write` can be empty. The two ids and the notes are cleared with the request's other identifying fields, at the end of your plan's retention window. An id is not something to reconcile a bill by: providers report usage by the day, not by the request.

**`cost_microdollars` is `null`, and `cost_usd` is `"unpriced"`, when TOLVYN could not read the price for a request.**
The request was served and nothing was billed for it. It is never shown as $0. Every export of request rows writes an
entry in your audit log, with who exported, the filters used and the number of rows.

### `GET /v1/usage/by-model`

Aggregates by `model_id`.

### `GET /v1/usage/by-team`

Aggregates by `team_id`.

### `GET /v1/usage/by-service`

Aggregates by `service_name`.

### `GET /v1/usage/by-user`

Aggregates by `X-Tolvyn-User` header value.

### `GET /v1/usage/by-user/{user}`

Detail view for one user — all requests, breakdown by service/model.

### `GET /v1/usage/by-end-customer`

Aggregates by `X-Tolvyn-End-Customer`.

### `GET /v1/usage/by-end-customer/{customer}`

Detail view for one end customer.

### `GET /v1/usage/requests/{id}`

Single request with full metadata, ledger linkage, and tag map. It carries `requested_model`, `model_substituted`,
`latency_tolvyn_ms` and `latency_provider_ms` as above, and `requested_tier` and `served_tier`: the processing tier your request asked for and the tier the provider
reported serving. `served_tier` comes only from the provider's response, never from your request, and it is the tier the
request was billed at; it is `null` when the provider reported none. A Claude request that ran on a fallback model has a
speed for each attempt, in its notes. `notes` holds TOLVYN's own marks on the request, as the CSV export does; it is
absent when there are none.

A call that was cut before its answer also has `unknown_cost`:

| Field | What it holds |
|---|---|
| `state` | `correctable`, `corrected`, or `not_correctable` when no charge was recorded for it |
| `at_least_usd`, `at_most_usd` | the least and the most the call can have cost; the most is what its budgets were charged. Also as `at_least_microdollars` and `at_most_microdollars` |
| `budgets` | each budget it was charged to: `name`, `period_start`, `period_end`, `state` (`open`, `ended` or `deleted`), and what a correction gave back, `credited_usd` and `credited_microdollars` |
| `entered_by_a_person` | once corrected: `amount_usd`, `amount_microdollars`, `by`, `at` and `reason` |

### `POST /v1/usage/requests/{id}/correction`

JWT-required, owner or admin. Enters, once, what the provider billed for a cut call. See
[Correct the charge](../features/metering-accuracy.md#correct-the-charge).

```json
{"amount_usd": "0.019", "reason": "OpenAI usage page, 27 Dec"}
```

`amount_usd` is text, with at most six decimals. The answer is the call's `unknown_cost`, as above.

| Status | `error` | When |
|---|---|---|
| 400 | `invalid_amount` | the amount is not a plain number with at most six decimals |
| 400 | `amount_out_of_range` | it is below the least or above the most; the message names both |
| 400 | `reason_required` | the reason is not 3 to 500 characters |
| 403 | `forbidden` | you are not an owner or admin |
| 404 | `not_found` | there is no such request in your account |
| 409 | `already_corrected` | an amount was already entered; the message says which, by whom and when |
| 409 | `not_correctable` | the request has no charge that can be corrected |
| 503 | `budgets_busy` | your budgets are in use. Nothing was changed: try again |

### `GET /v1/usage/timeseries`

Cost over time, bucketed by day. Accepts `?bucket=day|hour`.

```json
{
  "data": [
    {"bucket":"2026-05-17","cost_microdollars":1850000,"cost_usd":"1.85","requests":215}
  ]
}
```

### Spec-path aliases

These resolve to the same handlers for spec compatibility:

| Alias | Routes to |
|---|---|
| `GET /v1/cost/summary` | `GET /v1/usage/summary` |
| `GET /v1/cost/by-team` | `GET /v1/usage/by-team` |
| `GET /v1/cost/by-model` | `GET /v1/usage/by-model` |
| `GET /v1/cost/by-service` | `GET /v1/usage/by-service` |
| `GET /v1/cost/timeseries` | `GET /v1/usage/timeseries` |
| `GET /v1/keys` / `POST /v1/keys` / `DELETE /v1/keys/{id}` | `/v1/api-keys` |
| `GET /v1/providers` / `POST /v1/providers` / `DELETE /v1/providers/{id}` | `/v1/provider-keys` |

---

## Audit

### `GET /v1/audit`

JWT-required. Paginated audit log with optional `?actor_type=`, `?action=`, `?from=`, `?to=`, and `?format=csv`.

```json
{
  "data": [
    {
      "id": "...",
      "tenant_id": "...",
      "actor_type": "user",
      "actor_id": "...",
      "action": "user.login",
      "resource_type": null,
      "resource_id": null,
      "ip_address": "1.2.3.4",
      "details": {},
      "created_at": "2026-05-17T15:51:00Z"
    }
  ],
  "total": 142,
  "limit": 50,
  "offset": 0
}
```

---

## Ledger

### `GET /v1/ledger`

JWT-required. Paginated hash-chained audit ledger of every proxied request. Accepts `?limit=0` for the total alone, with no rows; `?from=`, `?to=`, and `?format=csv` (a [read-only member](../features/roles.md) gets `403` `csv_export_restricted` unless an admin has allowed it) for full export.

```json
{
  "data": [
    {
      "id": "...",
      "sequence_number": 1843,
      "request_id": "...",
      "cost_microdollars": 8400,
      "cost_usd": "0.0084",
      "provider": "openai",
      "model_id": "gpt-4o",
      "tokens_input": 120,
      "tokens_output": 35,
      "hierarchy_path": "/backend/summarizer",
      "record_hash": "a1b2c3d4...",
      "created_at": "2026-05-17T15:48:00Z"
    }
  ],
  "total": 1843,
  "limit": 50,
  "offset": 0
}
```

CSV export includes `previous_hash` and `hmac_signature`. It shows how the records link, but it does not carry every hashed field, so a record's hash cannot be re-derived from it.

### `GET /v1/ledger/verify`

JWT-required. Walks the chain from `?from_seq=` to `?to_seq=` (defaults: 1 to current max), recomputes every hash, and verifies HMACs.

```json
{"valid":true,"records_checked":1843,"first_seq":1,"last_seq":1843}
```

On failure, returns the sequence number that broke the chain.

---

## Alerts

All require JWT.

### `GET /v1/alerts`

Paginated. Filters: `?acknowledged=true|false`, `?severity=info|warning|critical`.

```json
{
  "data": [
    {
      "id": "...",
      "alert_type": "budget_threshold",
      "severity": "warning",
      "title": "Backend team at 80% of monthly budget",
      "acknowledged": false,
      "created_at": "2026-05-17T10:00:00Z",
      "metadata": {"budget_id":"...","threshold":0.8}
    }
  ],
  "total": 8,
  "limit": 50,
  "offset": 0
}
```

### `PUT /v1/alerts/{id}/acknowledge`

Marks an alert acknowledged. Aliased as `PUT /v1/alerts/{id}/ack`.

### `POST /v1/alerts/test`

Sends a test alert through the configured Slack webhook and email destinations.

```json
{"sent_to":["slack","email"]}
```

---

## Models

All require JWT.

### `GET /v1/models`

Priced models with their current rates. Optional `?provider=` filters by provider
(e.g. `?provider=openai`); `total` is the number of rows returned, after that filter.

```json
{
  "data": [
    {
      "model_id": "gpt-4o",
      "provider": "openai",
      "model_family": "gpt-4o",
      "display_name": "GPT-4o",
      "pricing_input_per_mtok": 2.5,
      "pricing_output_per_mtok": 10.0,
      "pricing_cached_per_mtok": 1.25,
      "context_window": 128000
    }
  ],
  "total": 1
}
```

`model_family`, `pricing_cached_per_mtok`, `context_window` and `deprecated_at` are
omitted when not set, so treat all four as optional. `model_family` in particular is
absent for most rows.

`pricing_per_minute` is the price of a minute of audio, in USD, for a model its provider prices that way (OpenAI's
transcription models). It is omitted for every other model. A model priced by the minute alone has `null` for
`pricing_input_per_mtok` and `pricing_output_per_mtok`.

A model its provider has scheduled to retire stays in the list until the date, with
`retires_at` (RFC 3339, UTC) and, where the provider names one, `replacement_model_id`.
A retirement takes effect at 00:00 UTC on the provider's shutdown date. TOLVYN schedules
one only when the provider publishes a firm date, never an earliest-possible one.

`rate_upper_bounds` lists the rates that are upper bounds. Where a provider prices two
kinds of tokens differently and TOLVYN records them at one rate (for example text and
image input), that rate is the higher of the two, so a cost recorded with it is not
below the provider's published rate for any of these tokens, and may be above it.
`retires_at`, `replacement_model_id` and
`rate_upper_bounds` are omitted when not set, like the other optional fields:

```json
{ "model_id": "claude-sonnet-4-5", "provider": "anthropic",
  "display_name": "Claude Sonnet 4 5",
  "pricing_input_per_mtok": 3.0, "pricing_output_per_mtok": 15.0,
  "retires_at": "2026-11-30T00:00:00Z", "replacement_model_id": "claude-sonnet-5-5" }
```

Models we have retired are **left out by default**. Add `?include_deprecated=true` to
include them; on those rows `deprecated_at` is an RFC 3339 timestamp:

```json
{ "model_id": "gpt-4-0125-preview", "provider": "openai",
  "display_name": "GPT-4 Turbo Preview (Jan 2024)",
  "pricing_input_per_mtok": 10.0, "pricing_output_per_mtok": 30.0,
  "deprecated_at": "2026-10-05T09:12:44Z" }
```

**Retiring a model does not block requests for it**, and usage you already paid for
keeps its model name. Use `?include_deprecated=true` when a tool needs to name a
retired model from your historical usage. Without it, the list holds only models
TOLVYN still offers; a retired model will usually be rejected by the upstream
provider.

A model's lifecycle comes with it, each field omitted when not set:

- `replacement_model_id` is the model the provider names as the replacement.
  Where the provider names a mode as well, `replacement_mode` gives it, for
  example `reasoning.mode: pro`.
- `retired_date_published` is given for a retired model. It is `false` when the
  provider published no shutdown date: `deprecated_at` is then the time TOLVYN
  stopped offering the model, not a provider's date.
- `routed_to` names the model the provider serves in place of this one, since
  `routed_since` (RFC 3339). TOLVYN records a request that names this model at the
  price of the model the provider reports it served; the row's own rates follow
  that model's, from the dates TOLVYN's notices give.

```json
{ "model_id": "o1-pro", "provider": "openai",
  "deprecated_at": "2026-10-23T00:00:00Z", "retired_date_published": true,
  "replacement_model_id": "gpt-5.6-sol", "replacement_mode": "reasoning.mode: pro" }
{ "model_id": "gemini-3.7-flash", "provider": "google",
  "routed_to": "gemini-3.8-flash", "routed_since": "2026-10-08T00:00:00Z" }
```

(Other fields left out.)

### `GET /v1/models/changes`

Active pricing change notifications — models whose price changed in the last 30 days and which the tenant has used.

### `GET /v1/models/changes-history`

Full history of pricing changes the tenant has acknowledged or dismissed.

In both, a change's `notes` is written from the change itself (the model, what changed, from when, and the provider's
page that states it), as is each `reason` on the Events page; an advance notice's `notes` is the notice's own text.
A change whose `model_id` is `*ALL*` is about every model of its provider that it names; its `notes` is also the notice's
own text.

---

## Savings

All require JWT.

### `GET /v1/savings`

Nightly-computed savings findings (small-token-request batching, idle models, downgrade opportunities, etc.).

```json
[
  {
    "id": "...",
    "finding_type": "model_downgrade_opportunity",
    "model_id": "gpt-4o",
    "service_name": "summarizer",
    "period_start": "2026-05-10T00:00:00Z",
    "period_end": "2026-05-17T00:00:00Z",
    "current_cost_microdollars": 8500000,
    "optimized_cost_microdollars": 2100000,
    "savings_microdollars": 6400000,
    "recommendation_text": "Switching to gpt-4o-mini for summarizer requests under 500 tokens would save ~$6.40/week.",
    "dismissed": false,
    "created_at": "2026-05-17T02:00:00Z"
  }
]
```

### `POST /v1/savings/{id}/dismiss`

Marks a finding dismissed so it stops appearing in the dashboard.

---

## Webhooks

All require JWT. Maximum 10 endpoints per tenant.

### `GET /v1/webhooks`

```json
{
  "webhooks": [
    {
      "id": "...",
      "url": "https://hooks.example.com/tolvyn",
      "event_types": ["alert.budget_threshold","alert.kill_switch"],
      "active": true,
      "created_at": "2026-05-17T14:00:00Z",
      "updated_at": "2026-05-17T14:00:00Z",
      "last_delivery_at": "2026-05-17T15:45:00Z",
      "last_status": "success"
    }
  ],
  "total": 1
}
```

### `POST /v1/webhooks`

| Field | Type | Required |
|---|---|---|
| `url` | string | yes — must start with `https://` |
| `event_types` | string[] | yes — at least one (`alert.budget_threshold`, `alert.kill_switch`, `alert.all`, ...) |

The response includes the HMAC `secret` **once**. Save it — it is the signing key for verifying incoming webhook deliveries.

```json
{
  "id": "...",
  "url": "https://hooks.example.com/tolvyn",
  "event_types": ["alert.all"],
  "active": true,
  "created_at": "...",
  "updated_at": "...",
  "secret": "wh_a1b2c3d4..."
}
```

Errors: `422 max_webhooks` (limit of 10), `400 invalid_url`, `400 invalid_event_type`.

### `PUT /v1/webhooks/{id}`

Updates `url`, `event_types`, and/or `active`.

### `DELETE /v1/webhooks/{id}`

Returns `204 No Content`.

### `GET /v1/webhooks/{id}/deliveries`

Recent delivery attempts. Each row includes `status_code`, `attempt_count`, `next_retry_at`, `delivered_at`, `error_message`.

### `POST /v1/webhooks/{id}/test`

Triggers a synthetic `webhook.test` delivery.

---

## Kill switches

All require JWT. Maximum 10 active per tenant.

### `POST /v1/kill`

| Field | Type | Required |
|---|---|---|
| `scope_type` | string | yes — `team`, `service`, `agent`, `api_key`, or `all` |
| `scope_value` | string | yes (or `*` for `all`) |
| `reason` | string | no |

```bash
curl -X POST https://api.tolvyn.io/v1/kill \
  -H "Authorization: Bearer <jwt>" \
  -H "Content-Type: application/json" \
  -d '{"scope_type":"team","scope_value":"backend","reason":"Investigating runaway agent"}'
```

```json
{
  "id": "...",
  "scope_type": "team",
  "scope_value": "backend",
  "reason": "Investigating runaway agent",
  "activated_by": "9f8d6a4e-...",
  "activated_at": "2026-05-17T15:55:00Z"
}
```

When the kill switch is active, matching requests at the proxy receive **HTTP 451 Unavailable For Legal Reasons** without reaching the provider. Six calls that only stop spending, such as cancelling a batch job, still pass, unless the kill is on the key itself: see [Calls that still pass](../features/kill-switch.md#calls-that-still-pass).

For a team, `scope_value` may be the team's name (any case) or id; the id is stored and returned. A name no team has is `400 team_not_found`, a name two teams share `409 ambiguous_team_name`.

### `GET /v1/kill`

Returns the active kill switches only, newest first: `{"kills": [...], "total": n}`. Lifted ones are kept for the audit trail but not listed.

### `DELETE /v1/kill/{id}`

Deactivates a kill switch (sets `deactivated_at`). Past activations are retained for audit. Returns `204 No Content`. `{id}` is the full id from `GET /v1/kill`: anything else is `400 invalid_kill_id` and nothing is lifted; an unknown or already-lifted id is `404 not_found`.

---

## Reconciliation

All require JWT. Upload provider invoice CSVs and the server matches them against the ledger.

### `POST /v1/reconciliation/upload`

`multipart/form-data` request.

| Field | Type | Required | Description |
|---|---|---|---|
| `file` | file | yes | CSV export from the provider's billing console |
| `provider` | string | yes | `openai`, `anthropic`, or `google` |
| `invoice_month` | string | yes | `YYYY-MM` |

```bash
curl -X POST https://api.tolvyn.io/v1/reconciliation/upload \
  -H "Authorization: Bearer <jwt>" \
  -F "file=@openai-may-2026.csv" \
  -F "provider=openai" \
  -F "invoice_month=2026-05"
```

```json
{
  "id": "...",
  "provider": "openai",
  "invoice_month": "2026-05",
  "status": "completed",
  "invoice_total_usd": "1240.55",
  "ledger_total_usd": "1241.10",
  "delta_usd": "-0.55",
  "matched_lines": 12,
  "unmatched_lines": 0
}
```

Errors: `400 bad_request` (missing field), `400 invalid_provider`, `422 parse_error` (CSV malformed).

### `GET /v1/reconciliation`

Lists prior reconciliation runs.

### `GET /v1/reconciliation/{id}`

Detail view including per-model delta breakdown.

### `DELETE /v1/reconciliation/{id}`

Returns `204 No Content`.

---

## SSE — live tail

### `GET /v1/stream/tail`

JWT-required. Server-Sent Events stream of proxied requests in real time. Used by the dashboard's live-tail view and by `tolvyn tail` CLI.

Query parameters (all optional, additive):

| Param | Type | Description |
|---|---|---|
| `team` | string | Filter by team name |
| `service` | string | Filter by service name |
| `model` | string | Filter by model ID |
| `min_cost` | int64 | Filter by cost in microdollars |

```bash
curl -N https://api.tolvyn.io/v1/stream/tail \
  -H "Authorization: Bearer <jwt>"
```

```
data: {"type":"streams","open":1,"limit":10}

data: {"type":"request","id":"...","provider":"openai","model_id":"gpt-4o","cost_microdollars":8400,"team":"backend","service":"summarizer","status_code":200,"latency_ms":412,"created_at":"2026-05-17T15:48:00Z"}

data: {"type":"heartbeat"}
```

The first event says how many of the account's live-tail streams are open, this one included, and the most it may hold: 10. One more is answered `429 too_many_streams` with a `Retry-After` header in seconds: close a stream, or retry then.

A `heartbeat` event is emitted every 15 seconds so intermediate proxies do not close the connection.

The stream ends when your session does, and its last event is `{"type":"session_ended"}`: within 15 seconds after you sign out, change or reset your password, are removed from the account or have your role changed; within 45 seconds after the account is suspended or closed; and when the token the stream was opened with expires. Sign in again and reconnect.

---

## Proxy

Proxy endpoints accept the OpenAI, Anthropic and DeepSeek APIs on the corresponding path prefix, and Google's native Gemini API. Gemini's OpenAI-compatible endpoint is not supported: see `/v1/proxy/google/*` below.

### Limits per account

Each account can have 8 proxy calls open at once on the Free plan and 32 on every paid plan, and can start 600 proxy calls a minute on any plan. A minute is a fixed one-minute window that starts with the account's first call in it, and a call refused for open calls counts toward its 600. A call over either limit is answered `429` before it reaches the provider, with a `Retry-After` header in seconds and the error `too_many_open_calls` or `rate_limited`; it is not sent, not metered and costs nothing. All of the account's keys share these limits. If your traffic needs more, write to sales@tolvyn.io.

### `/v1/proxy/openai/*`

Proxies everything matching the OpenAI API surface. Authentication is `Authorization: Bearer tlv_live_...` (a TOLVYN API key, not an OpenAI key).

```bash
curl https://proxy.tolvyn.io/v1/proxy/openai/v1/chat/completions \
  -H "Authorization: Bearer tlv_live_..." \
  -H "Content-Type: application/json" \
  -d '{"model":"gpt-6-luna","messages":[{"role":"user","content":"Hello"}]}'
```

### `/v1/proxy/anthropic/*`

```bash
curl https://proxy.tolvyn.io/v1/proxy/anthropic/v1/messages \
  -H "Authorization: Bearer tlv_live_..." \
  -H "anthropic-version: 2023-06-01" \
  -H "Content-Type: application/json" \
  -d '{"model":"claude-haiku-4-5","max_tokens":1024,"messages":[{"role":"user","content":"Hello"}]}'
```

### `/v1/proxy/google/*`

Proxies Google's **native** Gemini API: `/v1beta/models/<model>:generateContent`, `:streamGenerateContent`, `:embedContent` and `:batchEmbedContents`. The TOLVYN API key may be passed as `Authorization: Bearer` or `x-goog-api-key`. TOLVYN sends your Google key to Google in `x-goog-api-key`; both formats Google issues, `AQ.…` and `AIza…`, work.

```bash
curl https://proxy.tolvyn.io/v1/proxy/google/v1beta/models/gemini-3.1-flash-lite:generateContent \
  -H "x-goog-api-key: tlv_live_..." \
  -H "Content-Type: application/json" \
  -d '{"contents":[{"parts":[{"text":"Hello"}]}]}'
```

**Gemini's OpenAI-compatible endpoint is not supported.** A call to `/v1/proxy/google/v1beta/openai/...` is answered `501` with the error `endpoint_not_supported`, and nothing is sent to Google. Use the native paths above, which the Google GenAI SDKs call by default.

**Gemini's Files API upload is not supported.** A call to `/v1/proxy/google/upload/...` (what `client.files.upload()` sends) is answered `501` with the error `endpoint_not_supported`, and nothing is sent to Google. Upload the file with your Google key directly to Google, then pass the file's URI in a `generateContent` request through TOLVYN:

```json
{"contents":[{"parts":[{"text":"Transcribe this."},{"file_data":{"mime_type":"audio/wav","file_uri":"https://generativelanguage.googleapis.com/v1beta/files/abc123"}}]}]}
```

That request is metered and priced like any other, audio included. A budget's check before the call counts the request body only, so it cannot see how long the referenced file is; the cost recorded afterwards is right. A small file can also be sent inline (`inline_data`) through TOLVYN: a proxy request body is limited to 10 MB, and base64 makes a file about a third larger, so about 7 MB of file.

### `/v1/proxy/deepseek/*`

DeepSeek is OpenAI-compatible — call it on this path with the OpenAI request shape and `model: "deepseek-flash"`. Authentication is `Authorization: Bearer tlv_live_...` (or `x-api-key`).

```bash
curl https://proxy.tolvyn.io/v1/proxy/deepseek/chat/completions \
  -H "Authorization: Bearer tlv_live_..." \
  -H "Content-Type: application/json" \
  -d '{"model":"deepseek-flash","messages":[{"role":"user","content":"Hello"}]}'
```

DeepSeek may answer as a different model name than the one you sent (for example `deepseek-v4-flash`); usage shows the name DeepSeek reports, at that model's rate. The older names `deepseek-chat` and `deepseek-reasoner` still work.

### What TOLVYN changes in a call

The provider receives the body you sent, byte for byte, and you receive the body it answers. These are the only exceptions:

- **A streamed OpenAI call to `/v1/chat/completions` or `/v1/completions`.** TOLVYN adds `"stream_options": {"include_usage": true}`, or sets `include_usage` to `true` in the `stream_options` you sent. Without it OpenAI streams no token counts, and the call's cost could only be estimated. OpenAI then sends one more chunk just before `data: [DONE]`: it holds `usage`, and its `choices` list is empty. TOLVYN reads it for metering, and passes it to you only if your own call set `include_usage` to `true`. Every other chunk reaches you as OpenAI sent it, and holds `"usage": null`, which OpenAI leaves out when usage is not asked for. No other route, and no other provider, is sent a field you did not send.
- **Your keys.** Your TOLVYN key is taken out, and your provider key goes in the header that provider reads. A `key` parameter in a Google address is removed.
- **Headers that are not sent on.** `X-Tolvyn-*`, `Helicone-*` and `X-Portkey-*`; cookies and proxy credentials; and the headers that say where a call came from (`Forwarded`, `X-Forwarded-*`, `X-Real-IP`, `True-Client-IP`, `CDN-Loop`, and `CF-*` except Cloudflare AI Gateway's `cf-aig-*`). `Accept-Encoding` is TOLVYN's own: it asks for a compressed answer and passes it to you uncompressed.
- **Anthropic's version.** `anthropic-version` is always sent as `2023-06-01`, whatever version your call names.
- **An OpenAI path without `/v1`.** `/chat/completions` is sent as `/v1/chat/completions`.
- **A custom connection.** The address, the query parameters and the key header are the ones you set for it.
- **A call that only stops spending,** while a kill switch or a used-up budget applies: [only its address is sent](../features/kill-switch.md#calls-that-still-pass).

### Proxy-specific status codes

| Status | Meaning |
|---|---|
| `400 ambiguous_path` | The request's path holds an encoded `?`, `#` or `%` (`%3F`, `%23`, `%25`), so the provider would read a different path from the one TOLVYN meters. TOLVYN refused it before calling the provider. Sent with `x-should-retry: false` |
| `400 async_usage_not_capped` | A batch submission (an OpenAI fine-tuning job or eval run included), or an OpenAI response or a custom connection's call with `background: true`, while a hard or approval budget applies: its cost arrives after the call returns, so no budget can hold it. TOLVYN refused it before calling the provider; send it as an ordinary call, or where only a soft budget applies. Sent with `x-should-retry: false` |
| `400 invalid_model_name` | The request's model name contains a NUL character or is not valid UTF-8. TOLVYN refused it before calling the provider |
| `400 model_name_too_long` | The request's model name is longer than 100 characters. TOLVYN refused it before calling the provider |
| `400 output_limit_required` | A call through a custom connection to a model that its priced-as catalogue does not hold sets no output limit, the connection has no maximum output, and a hard or approval budget applies. TOLVYN refused it before calling the provider; set the request's output limit, or the connection's maximum output on the **Providers** page. Sent with `x-should-retry: false` |
| `400 request_body_too_slow` | The request's body did not arrive whole within 5 minutes, or it was the slowest of many slow ones. It was not sent to the provider. Sent with `x-should-retry: false`. See [A request that arrives too slowly](../features/metering-accuracy.md#a-request-that-arrives-too-slowly) |
| `400 request_not_readable` | While a hard or approval budget applies, a request whose cost TOLVYN cannot hold: one that is compressed, is not JSON, names no model, sends more than once a field that decides its cost, or hands out a key or starts a session that spends directly with the provider. The message says what to change, and [Budgets](../features/budgets.md#a-request-tolvyn-cannot-read) lists every case. The provider is not called. Sent with `x-should-retry: false` |
| `401 missing_auth` | No TOLVYN key was sent |
| `401 invalid_key` | The TOLVYN key is invalid or revoked |
| `403 key_team_not_in_account` | The key is bound to a team that is not one of this account's teams. TOLVYN refused the request before calling the provider; create a new key bound to one of this account's teams, or with no team |
| `409 provider_credentials_missing` | No provider key is configured for the requested provider. Add one on the **Providers** page, then send the request again |
| `429 stop_limit_reached` | A kill switch or a used-up budget applies, and this key has sent more than 30 calls in a minute, or 100 in a UTC day, that only stop spending. Retry after the `Retry-After` seconds |
| `429 budget_exceeded` | A hard budget would be exceeded by this request. Sent with `x-should-retry: false` |
| `429 budget_approval_required` | An approval-mode budget is at its cap; an approval request was created. Sent with `x-should-retry: false` |
| `451 kill_switch_active` | A kill switch is active for the request's scope |
| `503 tolvyn_unavailable` | TOLVYN was unavailable and did not forward the request; sent with the header `X-Tolvyn-Unavailable: 1`. The SDKs' fail-open triggers on this (a provider's own `503` comes without the header and does not) |

All other responses pass through from the provider, with [the exceptions listed above](#what-tolvyn-changes-in-a-call).

---

## Public

### `GET /v1/public/cost-index`

No auth, CORS open. Aggregate AI cost data contributed by the tenants who have explicitly turned data sharing on (k-anonymity threshold: 3 tenants).

**Paused.** While the index is paused this answers `200` with `"paused": true`, the message "The AI Cost Index is paused while we change how figures are combined. No figure is published.",
and empty `data` and `summary`. See [AI Cost Index](../features/cost-index.md).

Query parameters (all optional):

| Param | Type | Description |
|---|---|---|
| `provider` | string | Filter by `openai`, `anthropic`, `google` |
| `model_id` | string | Filter by specific model |
| `days` | int | Look-back window, 1–365 (default 90) |

```bash
curl "https://api.tolvyn.io/v1/public/cost-index?provider=openai&days=30"
```

```json
{
  "data": [
    {
      "date": "2026-05-17",
      "provider": "openai",
      "model_id": "gpt-4o",
      "model_family": "gpt-4o",
      "avg_cost_usd": "0.00842133",
      "p50_cost_usd": "0.00521000",
      "p95_cost_usd": "0.02410000",
      "total_requests": 184320,
      "tenant_count": 47
    }
  ]
}
```

Only buckets with `tenant_count >= 3` are returned.

---

## Operator API

All require `Authorization: Bearer <TOLVYN_OPERATOR_TOKEN>` (a server-side static token, not a JWT). These endpoints back the operator dashboard at `admin.tolvyn.io` and are not intended for tenant-facing use.

### `POST /v1/operator/auth/verify`

Verifies the operator token is valid. Returns `200 OK` if so, `401 unauthorized` otherwise.

### `GET /v1/operator/tenants`

Paginated list of all tenants.

### `GET /v1/operator/tenants/{id}`

Tenant detail: plan, subscription, usage rollup, provider key inventory, recent audit events.

### `PUT /v1/operator/tenants/{id}`

Operator update of tenant fields (`plan_tier`, `status`, `included_requests`, manual notes).

### `GET /v1/operator/stats`

Platform-wide stats: total tenants, total requests, total cost, MRR, churn signals.

### `GET /v1/operator/models`

All models across all tenants (operator-visible, includes inactive).

### `POST /v1/operator/models`

Adds a new model row.

### `PUT /v1/operator/models/{id}`

Updates a model (pricing, context window, deprecation status).

### `GET /v1/operator/models/changes`

Pricing change records — both auto-detected (via scraper) and operator-curated.

### `POST /v1/operator/models/changes`

Manually create a pricing change announcement.

### `POST /v1/operator/email/test`

Sends a test email through the operator's mail integration.

### `GET /v1/operator/health`

Operator-side health probe — returns DB connection pool stats, background goroutine status, queue depths.

### `GET /v1/operator/alerts/stats`

Counts of alerts emitted by type and severity over the last 30 days.

### `POST /v1/operator/savings/recompute`

Forces an immediate run of the nightly savings analyzer (normally scheduled at 02:00 UTC).

### `GET /v1/operator/pricing-candidates`

Pricing candidates surfaced by the daily scraper that have not yet been approved or rejected.

### `POST /v1/operator/pricing-candidates/{id}/approve`

Approves a candidate. The price is applied to the `models` table and appended to `pricing_history`.

### `POST /v1/operator/pricing-candidates/{id}/reject`

Rejects a candidate.

### `POST /v1/operator/scraper/run`

Triggers an immediate scrape of provider pricing pages (normally scheduled daily).

---

## Error reference

| Code | HTTP | Common cause |
|---|---|---|
| `invalid_body` | 400 | Request body is not valid JSON |
| `invalid_email` | 400 | Email format rejected by regex |
| `password_too_short` | 400 | Password less than 8 characters |
| `email_taken` | 400 | Email already registered (signup) |
| `name_required` | 400 | Required field omitted |
| `amount_required` | 400 | `amount_usd <= 0` on budget create |
| `invalid_scope_type` | 400 | `scope_type` not in allowed set |
| `scope_value_required` | 400 | Missing scope value when required |
| `limit_exceeded` | 400 | Tenant resource limit hit (10 kills, 10 webhooks, etc.) |
| `provider_required` / `key_required` | 400 | Provider key create — missing fields |
| `invalid_url` | 400 | Webhook URL not `https://` |
| `invalid_event_type` | 400 | Webhook event type not in registry |
| `invalid_provider` | 400 | Reconciliation provider not in `{openai,anthropic,google}` |
| `parse_error` | 422 | CSV body could not be parsed |
| `max_webhooks` | 422 | More than 10 webhook endpoints |
| `missing_auth` | 401 | No or malformed `Authorization` header |
| `invalid_token` | 401 | JWT signature failed or token revoked |
| `invalid_credentials` | 401 | Login email/password mismatch (also returned for unknown email) |
| `current_password_required` | 400 | Account update with `new_password` but no `current_password` |
| `rate_limited` | 429 | Per-IP rate limit on signup / login / forgot-password |
| `internal_error` | 500 | Server-side fault — check `/health`, contact support if persistent |

---

## See also

- [Integration Modes](../integration-modes.md)
- [Quickstart](../getting-started/quickstart.md)
- [CLI Reference](cli.md)
- [Python SDK](../sdks/python.md) · [Node.js SDK](../sdks/nodejs.md) · [Go SDK](../sdks/go.md)
