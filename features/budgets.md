# Budgets

Budgets cap AI spend by team, service, agent, or organization. A budget has a scope, an amount in USD, a period, and one of three modes:

- **`soft`** — alert only; never blocks.
- **`hard`** — block at the proxy (HTTP 429) before the provider is called once the cap would be exceeded.
- **`approval`** — block at the cap like `hard`, but additionally record a pending approval request so an administrator can grant a bounded, time-boxed extension.

---

## Overview

A budget is a row in the `budgets` table with these key fields:

| Field | Description |
|---|---|
| `scope_type` | `organization`, `team`, `service`, or `agent` |
| `scope_id` | A UUID, and what it holds depends on the scope: the **team's id** for `team`; a UUID **derived from the name** for `service` and `agent` (you pass the name, TOLVYN derives it — see [Service and agent names](#service-and-agent-names)); NULL for `organization` |
| `amount_microdollars` | Limit in microdollars (int64) |
| `period` | `daily`, `weekly`, or `monthly` |
| `mode` | `soft`, `hard`, or `approval` |
| `current_spend_microdollars` | Running spend in this period |
| `period_start` / `period_end` | Inclusive bounds of the current period |
| `settings` | JSONB; stores `last_alerted_threshold` for dedup |

Multiple budgets can apply to a single request (e.g. an org budget plus a team budget plus an agent budget). All are tracked simultaneously; hard limits across *any* applicable budget block the request.

---

## Scope hierarchy

When the proxy receives a request, it resolves all budgets matching the request's tenant, team, service, and agent. The resolver returns them sorted **most-specific first**:

```
agent  >  service  >  team  >  organization
```

The resolver sorts applicable budgets by the explicit ordering agent (most specific) → service → team → organization.

A request with team `backend`, service `summarizer`, and agent `claude-code` is checked against:

- Any `agent` budget created for the agent name `claude-code`
- Any `service` budget created for the service name `summarizer`
- Any `team` budget created for the `backend` team
- Any `organization` budget (no scope)

For `service` and `agent`, TOLVYN matches on a UUID it derives from the name you
gave when you created the budget — you never handle that UUID yourself. See
[Service and agent names](#service-and-agent-names).

All four can exist simultaneously and all four spend counters tick on every request.

---

## Hard mode

When `mode = "hard"`, requests are rejected at the proxy **before the provider is called** once the budget would be exceeded.

### How the check works (reservation-based pre-pay)

TOLVYN **estimates the cost of each request before sending it to the provider**. The estimate is conservative on purpose: it counts the most the call can use, so that a call the budget admits is covered. One kind of call can still cost more than is held: a long run of the provider's own tool steps (below).

- **Input:** one token for every byte of the request body (no token is shorter than a byte), plus 4,096 tokens for what the provider adds around the request. An inline audio part in a Google request is counted by its length, 25 tokens a second, instead of by its encoded bytes.
- **Output:** the output limit the request sets, in the field its provider reads:
  - OpenAI, and custom connections: `max_tokens`, `max_completion_tokens` or `max_output_tokens` (the largest, if more than one is set);
  - Google: `generationConfig.maxOutputTokens` (or `generation_config.max_output_tokens`);
  - DeepSeek's Responses API: `max_output_tokens`;
  - Anthropic, DeepSeek and the others: `max_tokens` (Anthropic's API requires it on every call).
- **No output limit set:** the model's maximum output, as its provider publishes it. An embeddings call has no output, so none is estimated. For a model with no maximum recorded, TOLVYN uses the largest maximum it records for the model's provider, or for any provider if it records none for that one.
- **A custom connection** to a model that its priced-as catalogue does not hold: the request's output limit; otherwise the connection's maximum output, which you set on the **Providers** page (`/providers`); otherwise, while a hard or approval budget applies, the call is refused with `400 output_limit_required` ([below](#a-custom-connection-with-no-maximum-output)).

- **The rate:** the highest the request can be charged. A request that asks for a faster service tier is estimated at that tier's rate. An OpenAI project can be set to use Fast by default, so an OpenAI request that names no `service_tier` is estimated at the model's Fast rate; send `service_tier: "default"` to estimate it at the standard rate. A cheaper tier (Flex) is estimated at the standard rate, and recorded at its own once the provider says it served the request on it. A prompt that may be written to the provider's cache is estimated at the cache-write rate; from 12 January 2027 that is every prompt to a Gemini 4 model ([why](metering-accuracy.md#gemini-4-cache-writes)). A model with no price TOLVYN knows, or none for what the call may use, is estimated at the highest rates its provider can bill.

- **An audio upload to OpenAI** (a transcription or a translation) is estimated by the recording's length, not its bytes, at the most OpenAI can bill for that length. A recording whose length cannot be read is estimated by its size.
- **A text-to-speech call to OpenAI** is estimated at $0.00003 for each character of its text and instructions, and charged that.
- **More than one answer** (`n`, `best_of`, `candidateCount`): the output is estimated once for each answer asked for.
- **Gemini's long decode** (a request with a `continuationToken`, or with an output limit above 65,536 tokens): each step sends back the prompt and everything written so far as input. So the estimate counts the prompt and the whole limit as input, at most 1,048,576 tokens together, and the output of one step, at most 65,536. Set a lower limit to hold less. A limit TOLVYN cannot read (in quotes, in exponent form, 0 or below, or above 10,000,000) counts as the whole 1,048,576. A custom connection priced as Google is estimated the same way, and never at less than its whole limit as output.
- **Input the provider keeps or fetches**, which the request body does not hold, is counted as well:
  - a turn that continues an earlier answer by its id (`previous_response_id`): what that answer used, when TOLVYN recorded it for your account from the provider's own usage; otherwise the model's whole context window. A request that continues an Anthropic message thread (`thread`, with a `previous_message_id`) is counted the same way, plus one more context window for the tools the thread keeps, which the request does not show, both at the cache-write rate. If the request carries the advisor tool's beta header, or goes through a custom connection, that window is counted at the highest rate Anthropic can bill;
  - an image given by its address or by a file id: the most the provider says one image can use, for each. An OpenAI computer screenshot by its address counts the same; one by a file id counts as a file;
  - any other input the provider keeps or fetches (a file, a document by its address, stored or cached content, an OpenAI Responses input item sent with its id, unless it is one TOLVYN counts, as said below): the model's whole context window;
  - the provider's own tools (web search, fetch, code execution, MCP, an advisor, compaction), in the request's `tools` or in an OpenAI `additional_tools` or `tool_search_output` input item (one sent with its `id` counts whatever tools it shows): one more context window, at the dearest model the call names. A long run of tool steps can still cost more than is held.

  **OpenAI Responses items sent back with their ids:** OpenAI can read the copy it stored instead of the one in your request, so under a hard or approval budget the stored item is counted as well as the request.
  - **What is counted:** a message, a reasoning item, or a call the model made to your own function or custom tool counts what the answer it came from used as output, once for all the items of that answer, when TOLVYN recorded that answer for the same connection and model. If you send one of them with more text than it came with, it counts that text instead, one token a byte, when that is more, and so do later requests that name it.
  - **What holds the model's whole context window:** any other item sent with its `id`: one from an answer TOLVYN did not record or could not read to its end, from more than 30 days ago (or your plan's retention, if shorter), from another connection or model, a call made by a program (programmatic tool calling), or of any other type, such as a web search.
  - **How to avoid the window:** use `previous_response_id` when TOLVYN recorded that answer. Or remove the `id` from all the items you send back, not only from some: OpenAI refuses a message sent with its id when the reasoning item it was stored with is missing. Without ids, send a message as its `role` and `content`, a function call with its `call_id`, `name` and `arguments`, and a reasoning item with its `encrypted_content`. If you send back other kinds of item, use `previous_response_id`.
  - **What holds nothing more:** a `call_id`, which is not an id in this sense; and an id sent to DeepSeek, which stores nothing.

  For a model with no context window recorded, TOLVYN uses the largest it records for the model's family, then for its provider, then for any provider. A JSON request body that cannot be read to its end counts as the last two together: two context windows.

For the other providers, a limit above 10,000,000 tokens is taken for a mistake: the estimate then uses `max_tokens` if the request sets it, otherwise the model's maximum output. `max_tokens` is counted at most 2,147,483,647.

Rather than comparing against the (lagging) recorded `current_spend`, the proxy **reserves** the estimate against the budget for the duration of the provider call, under a per-budget row lock. Concretely, for each hard budget it atomically:

1. locks the budget row (`SELECT … FOR UPDATE`) — this serializes concurrent requests against the same budget;
2. sums the in-flight reservations already held against that budget;
3. blocks if **`current_spend + reserved + this_estimate ≥ amount`**; otherwise inserts a reservation row and proceeds.

The reservation is **released when the request finishes** (success, error, or panic); a background sweeper reclaims any reservation orphaned by a process crash. This closes the concurrency window where many simultaneous requests could each pass against the same stale spend and collectively overshoot the cap.

A call that was sent and then cut before its answer is the exception: its cost is not known, so your budgets are charged the most it can have cost: what it was held at, up to the most its model can read and write, or more if your provider had already counted a longer prompt. (A batch job is not held, and is not charged.) That charge lasts until the budget's period ends, or until an owner or admin [corrects it](metering-accuracy.md#correct-the-charge). See [A call that is cut before its answer](metering-accuracy.md#a-call-that-is-cut-before-its-answer). The same happens when your own client stops waiting before the answer comes, so [set its timeout longer than your slowest call](metering-accuracy.md#client-timeouts).

If the budget check itself errors (a TOLVYN-side database failure), the request is **allowed through — TOLVYN fails open and never blocks a customer's AI call because of an internal error** (see [Fail-open](#fail-open)).

When a request would breach the cap, the proxy returns **HTTP 429 Too Many Requests** before contacting the provider, with the header `x-should-retry: false`: the same request is refused the same way, so a client that retries automatically should not retry it.

```json
{
  "error": "budget_exceeded",
  "budget_id": "e5f8a1b2-3c4d-5e6f-7a8b-9c0d1e2f3a4b",
  "scope": "team",
  "limit_usd": "1000.00",
  "spent_usd": "990.20",
  "estimated_usd": "12.40",
  "message": "Budget limit would be exceeded by this request. It sets no output limit, so TOLVYN reserved the model's maximum output (128000 tokens). Set max_completion_tokens to the most you need, and the reservation uses that instead. Contact your administrator.",
  "reserved_output_tokens": 128000,
  "output_limit_field": "max_completion_tokens"
}
```

- `estimated_usd` is the conservative estimate that triggered the block; the cost recorded after a response counts the tokens the provider reports, and is usually lower.
- `reserved_output_tokens` is the output the estimate assumed, and `output_limit_field` the request field that sets it for this provider. When the request set no output limit, setting that field to the most output you need lowers the estimate. When it did set one, the message names the limit and its field.
- When the estimate uses a faster service tier's rate, the message says which, and how to ask for the standard one.
- When the estimate counts input the provider keeps or fetches, the message says so, what the call would hold and what the budget has left: *This call would hold up to $…, because it continues an earlier answer the provider keeps, so what that answer used is held. This budget has $… left.* Two fields say the same: `hold_rule`, the reasons, comma-separated (`previous_answer`, `recorded_items`, `image_maximum`, `context_window`, `provider_tools`), and `remaining_usd`, what the budget has left. An approval-mode refusal carries them too.

Six calls still pass a used-up budget, because each only stops spending that has already begun, such as cancelling a batch job. They are listed, with their limits, under [Calls that still pass](kill-switch.md#calls-that-still-pass).

### A custom connection with no maximum output

A call through a custom connection to a model that its priced-as catalogue does not hold has no maximum output TOLVYN knows. If the request sets no output limit, the connection has no maximum output, and a hard or approval budget applies, the proxy returns **HTTP 400** before contacting the provider, with `x-should-retry: false`:

```json
{
  "error": "output_limit_required",
  "message": "This connection's model has no maximum output TOLVYN knows, so while a hard or approval budget applies a call through it must set its own output limit. Set max_tokens (or max_completion_tokens) on the request, or set the connection's maximum output in the dashboard under Providers (/providers).",
  "output_limit_field": "max_tokens"
}
```

Set the output limit on the request, or set the connection's **Maximum output** on the **Providers** page. With no hard or approval budget, nothing changes for these calls. A connection marked self-hosted and not priced is not affected.

### A request TOLVYN cannot read

While a hard or approval budget applies, a call has to be one TOLVYN can hold against the budget before it is sent. The proxy refuses one it cannot with **HTTP 400** before contacting the provider, with `x-should-retry: false`:

```json
{
  "error": "request_not_readable",
  "message": "This request is compressed, so TOLVYN cannot hold its cost against a budget before it is sent, and a hard or approval budget applies to it. Send the request uncompressed."
}
```

The message says what is wrong and what to change:

| The request | What to do |
|---|---|
| is compressed, or its body is not JSON | Send it uncompressed, as JSON |
| names no model | Name it in the `model` field. A call TOLVYN does not recognise is refused this way too: if it runs no model, make it where only a soft budget applies |
| sends a field more than once that decides what the call can cost: `model`, `max_tokens`, `max_completion_tokens`, `max_output_tokens`, `n`, `best_of`, `prompt`, `background`, Google's `generationConfig` and the `maxOutputTokens` and `candidateCount` in it, and for a text-to-speech call `input` and `instructions`. Another letter case or spelling of the same field counts | Send each field once |
| hands out a key, or starts a session, that spends directly with the provider: OpenAI's realtime, live and ChatKit calls, Google's ephemeral tokens | Make it where only a soft budget applies |
| has a path with an empty part or dots in it | Write the path as the provider's page does |
| can be read as a form that names another model | Send `Content-Type: application/json` |
| goes through a custom connection, and names one model in its path and another in its body, or has an empty body or a form | Name the same model in both, or name it in the `model` field of a JSON body |

A file upload to a built-in provider is not affected, and with no hard or approval budget nothing changes. A call that uses a stored prompt must name the model too. Some image and video calls may leave the model out, and a video remix has no field for it: name the model where the call allows it, or send the call where only a soft budget applies.

### What does NOT count

- The blocked request **never reaches the provider** — no upstream cost is incurred
- The blocked request **is not metered** — no row appears in the request log
- No tokens, no provider response time, no cost — the request exists only as a 429 to the client

---

## Soft mode

When `mode = "soft"`, the budget tracks spend and fires alerts at threshold crossings but **never blocks requests**. The proxy continues to forward requests to the provider after a soft budget is exceeded.

### Threshold levels

Threshold levels:

```go
var thresholds = []int{50, 75, 90, 100}
```

| Threshold | Severity |
|---|---|
| 50% | `info` |
| 75% | `warning` |
| 90% | `warning` |
| 100% | `critical` |

When a request pushes utilization past a threshold, an alert is inserted into the `alerts` table, an email is sent to the tenant's address (if SMTP is configured), and a webhook is dispatched (event type `alert.budget_threshold`).

### Dedup

Each budget tracks the last threshold it alerted for in its `settings.last_alerted_threshold` JSONB field. Once `90%` has fired, `50%`, `75%`, and `90%` are skipped for the rest of the period; only `100%` can still fire. The field resets to empty when the period rolls over.

---

## Approval mode (approve-and-wait)

When `mode = "approval"`, the budget enforces **exactly like `hard` at its cap** — the request is rejected with HTTP 429 and the provider is never called — but with one addition: the proxy records a **pending approval request** so an administrator can grant a bounded, time-boxed cap extension instead of editing the budget.

This is *not* a request queue. The blocked request is not stored or replayed; the caller receives a 429 with `x-should-retry: false`, so a client that retries automatically should not retry it, and can send it again once an approval is granted. An approval simply raises the effective cap for a while.

### What the proxy returns

Status: **HTTP 429 Too Many Requests**, with the header `x-should-retry: false`.

```json
{
  "error": "budget_approval_required",
  "status": "pending_approval",
  "budget_id": "e5f8a1b2-3c4d-5e6f-7a8b-9c0d1e2f3a4b",
  "scope": "team",
  "limit_usd": "1000.00",
  "estimated_usd": "12.40",
  "message": "Budget cap reached. An approval request has been created — an administrator must approve to continue. It sets no output limit, so TOLVYN reserved the model's maximum output (128000 tokens). Set max_completion_tokens to the most you need, and the reservation uses that instead.",
  "reserved_output_tokens": 128000,
  "output_limit_field": "max_completion_tokens"
}
```

### The flow

1. A request hits the cap on an `approval`-mode budget → **429** (provider not called).
2. The proxy records **one pending approval** for that budget and fires a single notification through the alerts channel. This is **deduplicated**: a burst of over-cap requests produces exactly one pending approval row and one alert, not a storm. (Recording the approval is best-effort — it never blocks or changes the 429.)
3. An administrator reviews pending approvals and either approves (with a bounded amount and time) or denies.
4. While an approval grant is active, the budget's **effective limit = `amount` + active grants**, computed atomically with the same reservation check, so requests flow again until the grant's amount or time runs out.

### Managing approvals (API)

| Endpoint | Purpose |
|---|---|
| `GET /v1/budget-approvals` | List approval requests (filter by status) |
| `POST /v1/budget-approvals/{id}/approve` | Grant a **bounded** extension |
| `POST /v1/budget-approvals/{id}/deny` | Deny the request |

Approve body: `{ "extra_usd": <float, required, > 0>, "duration_hours": <int, optional> }`.

- **`extra_usd`** is required and must be > 0 — an approval grants a bounded amount, never an open door.
- **`duration_hours`** defaults to **24** and is capped at **720 (30 days)** — a grant cannot be unbounded in time. The grant expires automatically at `now() + duration_hours`.

> **Setting `approval` mode:** create or edit an `approval`-mode budget via the **dashboard** or the API (`POST /v1/budgets` with `"mode": "approval"`). The CLI `tolvyn budgets create --mode` currently accepts `soft` and `hard` only — use the dashboard/API for approval mode until CLI support ships.

---

## Fail-open

Budget enforcement is **fail-open**: a TOLVYN-side error must never stop a customer's AI call.

- If the **plan/feature lookup** fails (so TOLVYN can't tell whether hard enforcement is enabled), the request is **allowed through** — the proxy does not hard-block on an unknown plan.
- If a **reservation/budget check** errors mid-flight, the proxy **logs and allows** the request rather than rejecting it.
- Only a genuine, successfully-evaluated breach produces a 429.

The same principle runs throughout the proxy hot path: when in doubt due to an internal failure, TOLVYN allows the call and records what it can — it is never a hard dependency that can take your AI offline. (Accounts with no subscription/legacy accounts still enforce budgets normally; only *errors* fail open.)

---

## Period types

| Period | Bounds (UTC) |
|---|---|
| `daily` | 00:00:00 → 23:59:59 of the same calendar day |
| `weekly` | Monday 00:00:00 → Sunday 23:59:59 |
| `monthly` | 1st of month 00:00:00 → last day of month 23:59:59 |

Period bounds are computed in UTC.

### Auto-reset

When the proxy resolves budgets for a request and finds one whose `period_end` is in the past, it resets that budget inline:

```sql
UPDATE budgets
SET    current_spend_microdollars = 0,
       period_start = <new start>,
       period_end   = <new end>,
       settings     = '{}'
WHERE  id = ?
  AND  period_end < now()
```

This means:

- A monthly budget rolls over at the start of each calendar month
- `current_spend_microdollars` resets to zero
- The `last_alerted_threshold` setting resets — so 50%/75%/90%/100% will fire again in the new period
- The reset is idempotent: if two requests arrive simultaneously, only the first wins the `UPDATE`; the second re-reads the updated row

The dashboard's budget list endpoint also resets expired periods so the UI reflects the current period even if no proxy request has triggered the reset yet.

---

## Creating a budget

### Dashboard

**Budgets → Create Budget**:

1. Pick a scope (Organization / Team / Service / Agent)
2. Enter the amount in USD
3. Pick a period (daily / weekly / monthly)
4. Pick a mode (soft / hard / approval)
5. Save

For a team scope, the dashboard provides a team picker. For a service or agent scope, you **type the name** — the same value your requests carry in `X-Tolvyn-Service` or `X-Tolvyn-Agent` (or that is bound to the API key). **It must match exactly**: the budget is matched on that name, so `checkout` and `Checkout` are two different services.

### API

`POST /v1/budgets` (see [API Reference](../reference/api.md#budgets) for the full schema):

```bash
curl -X POST https://api.tolvyn.io/v1/budgets \
  -H "Authorization: Bearer <jwt>" \
  -H "Content-Type: application/json" \
  -d '{
    "scope_type":  "team",
    "scope_id":    "b3e2c8a4-1f6d-4a8c-9e0f-7d1c4b2a3e5f",
    "amount_usd":  1000,
    "period":      "monthly",
    "mode":        "hard"
  }'
```

### CLI

```bash
tolvyn budgets create \
  --scope team \
  --team backend \
  --amount 1000 \
  --period monthly \
  --mode hard
```

CLI flags:

| Flag | Default | Notes |
|---|---|---|
| `--scope` | `org` | `org` → `organization` server-side |
| `--team` | — | Required when `--scope=team` |
| `--service` | — | Required when `--scope=service` |
| `--agent` | — | Required when `--scope=agent` |
| `--amount` | — | Required, > 0 |
| `--period` | `monthly` | `monthly`, `weekly`, `daily` |
| `--mode` | `soft` | `soft` or `hard` |

---

## Service and agent names

Services and agents are identified by **a name you choose**, carried on each
request in `X-Tolvyn-Service` / `X-Tolvyn-Agent` (or the `service` / `agent` SDK
option, or bound to the API key). Neither is a record in TOLVYN — there is no
"create a service" step — so the name is the whole of the identity.

When you create a service or agent budget you pass **the name**: `service_name`
or `agent_name`. TOLVYN derives a deterministic UUID from it and stores that in
the `scope_id` column, which is UUID-typed. At resolution time the proxy reads
the header, derives the same UUID, and matches. **You never see or supply that
UUID**, and `scope_id` in a create request is ignored for these two scopes.

**THE NAME MUST MATCH EXACTLY.** The derivation is over the literal string, so
`checkout` and `Checkout` are two different services and a budget on one will
never match traffic tagged with the other. If a budget shows no spend while the
corresponding page under Services or Features does, a name mismatch is the first
thing to check.

The derivation, for anyone who wants to reproduce it:

```go
// The same derivation is used for a service name and an agent name.
// ScopeNameToUUID converts the name to a deterministic UUID v5
// (SHA-1, DNS namespace) so it can be stored in the UUID-typed scope_id column.
func ScopeNameToUUID(name string) string {
    // DNS namespace UUID: 6ba7b810-9dad-11d1-80b4-00c04fd430c8
    ns := []byte{0x6b, 0xa7, 0xb8, 0x10, ...}
    h := sha1.New()
    h.Write(ns)
    h.Write([]byte(agentName))
    // ... format as UUIDv5
}
```

Properties:

- Same agent name + same namespace always yields the same UUID
- No collision-resolution table needed
- Two agents with the same name across different tenants share the same UUID, but they are separated by `tenant_id` in every query
- Agent names are case-sensitive — `Claude-Code` and `claude-code` are different agents

At budget-resolution time the proxy reads the header, runs the same derivation, and matches on the result. No reverse lookup is needed, and no name is stored in the matching column — the budget's display name is kept separately so the dashboard can show it back to you.

---

## Kill switch vs budget

| | Budget | Kill switch |
|---|---|---|
| Purpose | Spend cap with running counter | Block at once, whatever has been spent |
| What it tracks | `current_spend_microdollars` per period | Nothing — just a flag |
| When it blocks | `mode=hard` AND `spend >= amount` | Always (while active) |
| Calls that still pass | The six that [only stop spending](kill-switch.md#calls-that-still-pass) | The same six, but none for a kill on the key itself |
| Order in proxy | Checked after the kill switch | First check |
| HTTP response | `429 budget_exceeded` | `451 kill_switch_active` |
| Auto-reset | Yes, on period rollover | No — must be deactivated manually |
| Use for | Long-term cost control | Incident response, runaway agents |

Both can be active simultaneously. Kill switches are checked first.

---

## See also

- [Alerts](alerts.md) — budget threshold alert delivery
- [Kill Switch](kill-switch.md) — emergency block, whatever has been spent
- [API Reference: Budgets](../reference/api.md#budgets)
- [CLI Reference: `tolvyn budgets`](../reference/cli.md#tolvyn-budgets)
