# How TOLVYN Works

A technical overview of TOLVYN's architecture, request pipeline, and how it behaves when something fails.

---

## 1. Architecture

```
Your Application
      │
      │  Bearer tlv_live_...
      ▼
┌─────────────────────────────────────────────┐
│              TOLVYN Proxy                    │
│                                              │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐   │
│  │ Auth &   │  │  Budget  │  │ Metering │   │
│  │ Key Mgmt │→ │ & Kill   │→ │ & Ledger │   │
│  └──────────┘  └──────────┘  └──────────┘   │
│                                    │         │
│              Tail Hub ◄────────────┘         │
└─────────────────────────────────────────────┘
      │
      │  Bearer <your-provider-key>   (swapped by proxy)
      ▼
Provider API (OpenAI / Anthropic / Google / DeepSeek)
      │
      ▼
Response returned to your application
```

The proxy runs at `proxy.tolvyn.io`. The management API runs at `api.tolvyn.io`. The dashboard is at `app.tolvyn.io`.

---

## 2. Request pipeline

Every request through the TOLVYN proxy follows these steps:

1. **Extract bearer token** — the `Authorization: Bearer tlv_live_...` header is read (DeepSeek/Google clients may send it as `x-api-key` / `x-goog-api-key`; all are accepted).
2. **Key lookup** — the token is verified and the resolved identity (tenant, team, service) is briefly cached.
3. **Kill-switch gate** — if a kill switch matches the request's scope, the proxy returns **HTTP 451** immediately, before anything else. [Six calls that only stop spending](../features/kill-switch.md#calls-that-still-pass), such as cancelling a batch job, still pass.
4. **Provider credential resolution** — the tenant's encrypted provider key for the target provider is fetched and decrypted in memory.
5. **Budget enforcement** — applicable budgets are resolved (most-specific first: agent → service → team → organization), expired periods auto-reset, and `hard`/`approval` budgets are checked via a concurrency-safe reservation (see [Budgets](../features/budgets.md)). A breach returns **HTTP 429** before the provider is called; `soft` budgets only alert.
6. **Build outbound request** — the `Authorization` header is replaced with your provider key; TOLVYN attribution headers are consumed (not forwarded to the provider). The body goes as you sent it, with two exceptions: a streamed OpenAI chat or text completion is asked to report its token counts, and a call that only stops spending goes without its body while a kill switch or a used-up budget applies ([every change, listed](../reference/api.md#what-tolvyn-changes-in-a-call)).
7. **Forward to provider** — the request is sent upstream; time-to-first-token and total latency are measured.
8. **Meter and record** (background, fail-open) — token counts come from the provider's usage report, cost is computed, the request + ledger + budget spend + threshold alerts are written in one transaction, anomaly detection runs after, and a live event is published for `tolvyn tail`.
9. **Return response** — the provider's response reaches your application as it was sent, except the chunk of token counts that TOLVYN asked for and you did not ([every change, listed](../reference/api.md#what-tolvyn-changes-in-a-call)).

**Fail-open by design:** once the request is dispatched (step 7), an internal TOLVYN error is logged and does not stop the provider's response from reaching the caller. See [§6](#6-fail-open-behavior).

---

## 3. Provider keys vs TOLVYN keys

| Key type | Format | Purpose |
|---|---|---|
| TOLVYN API key | `tlv_live_...` | Authenticates your app to the proxy |
| Provider key | OpenAI / Anthropic / Google / DeepSeek format | Stored encrypted; used by the proxy to call the provider |

Your provider key is encrypted at rest with AES-256-GCM under a server-side master key, with your tenant id and the provider name bound into the ciphertext as additional authenticated data — so a stored key cannot be decrypted for a different tenant or a different provider. It is **never returned by the API after creation**. The proxy decrypts it only in memory, at request time. Your application code only ever holds the TOLVYN key.

---

## 4. The tamper-evident ledger

Every metered request is appended to a tamper-evident, hash-chained ledger:

- **Monotonic sequence numbers** per tenant — gaps indicate tampering.
- **SHA-256 hash chain** — each record commits to the prior record's hash.
- **Record hash** over the canonical record payload (tenant, sequence, request id, cost, provider, model, tokens, budget/enforcement status, …).
- **HMAC signature** over each record hash, using a server-side secret.

Verify the chain any time via `GET /v1/ledger/verify`. Costs are stored in **microdollars** (1 USD = 1,000,000 µ$) to avoid floating-point error — see [Metering Accuracy](../features/metering-accuracy.md). Full details: [Tamper-Evident Ledger](../features/ledger.md).

---

## 5. Attribution hierarchy

Requests can be tagged with attribution headers, used for budget scoping, usage analytics, and anomaly detection:

| Header | Purpose |
|---|---|
| `X-Tolvyn-Team` | Engineering team or cost center |
| `X-Tolvyn-Service` | Microservice or application name |
| `X-Tolvyn-Feature` | Feature or product area |
| `X-Tolvyn-Agent` | AI agent identifier |
| `X-Tolvyn-User` | End user within your app |
| `X-Tolvyn-End-Customer` | Your customer (for SaaS cost pass-through) |

### What an API key can fix

Binding is per dimension. When you create an API key you can bind any of **agent**, **team** and **service**, and each one is decided separately:

- **Bound:** the key decides. A header with a different value is ignored, the request is flagged `attribution_conflict`, and your team is alerted. The request still goes through.
- **Not bound:** the header decides.

**Feature, end customer and user cannot be bound.** They always come from the header.

For example, the key `support-prod` is bound to team `Support` and service `support-api`:

| Request sends | Recorded as | Flagged |
|---|---|---|
| `X-Tolvyn-Agent: triage-bot` | agent `triage-bot` | No: agent is not bound on this key |
| `X-Tolvyn-Feature: ticket-summary` | feature `ticket-summary` | No |
| `X-Tolvyn-End-Customer: acme` | end customer `acme` | No |
| `X-Tolvyn-Team: Support` | team `Support` | No: it matches |
| `X-Tolvyn-Team: Marketing` | team `Support` | **Yes: the header is ignored** |

Cost, budgets and kill switches all use the recorded values, so a header cannot move a bound key's traffic away from its budget or its kill switch. A key's bindings are set when it is created. To attribute traffic differently, create another key.

---

## 6. Fail-open behavior

Both SDKs ship with fail-open enabled by default (`fail_open=True` / `failOpen: true`), but it is **inert without a provider key** — with no key there is no fallback.

When fail-open is active and the TOLVYN proxy is unreachable (connection refused, DNS or TLS failure, a connect timeout, or TOLVYN's own `503` with `X-Tolvyn-Unavailable: 1` — **not** a provider's `503`, any other `5xx`, or a timeout after the request was sent), the SDK retries the request **directly against the provider** using your provider key. The request succeeds but is **not** metered, governed, or logged by TOLVYN for that call.

- HTTP **4xx** responses from the proxy (e.g. 401, 429, 451) are **not** retried — they are intentional governance decisions, not outages.
- **Proxy mode** (no SDK) has no automatic fallback — if the proxy is unreachable, the call fails. Add your own retry or use SDK mode for critical paths.

Budget/enforcement checks are themselves fail-open: a TOLVYN-side error never blocks your AI call (see [Budgets → Fail-open](../features/budgets.md#fail-open)).

---

## 7. Tenant isolation & security

- **Database-level isolation.** Tenant data is isolated at the database layer using PostgreSQL row-level security (enforced in production), on top of application-level tenant scoping — so a query for one tenant cannot read another tenant's rows.
- **Provider keys encrypted at rest** (AES-256-GCM under a server-side master key, with tenant id and provider bound in as additional authenticated data); never returned after creation.
- **No prompt or response storage** (see §8).

---

## 8. What TOLVYN does NOT do

- **No prompt storage** — TOLVYN does not log or keep the text of your requests.
- **No response storage** — provider responses stream through and are not retained.
- **No model hosting** — TOLVYN is a proxy and control plane, not a model provider.
- **No content filtering** — TOLVYN does not filter or modify prompt/completion content. As a call passes through, TOLVYN's software reads the request and the answer only to forward them, apply your budgets and count what was used.
- **Attribution tags are stored as you send them** — if a user, end-customer, service or agent value
  is personal data, TOLVYN stores it as such. Send neutral identifiers where you can; see
  [End customers](../features/end-customers.md) for how to avoid sending personal data.

---

## 9. Plans

| Plan | Included requests / month | Overage |
|---|---|---|
| Free | 10,000 | None (blocks at the limit) |
| Starter | 250,000 | None (blocks at the limit) |
| Growth | 2,000,000 | Need more? Talk to us before you reach it. |
| Scale | 10,000,000 | Need more? Talk to us before you reach it. |
| Enterprise | Set by contract | Custom |

The Free plan needs no credit card. See [app.tolvyn.io](https://app.tolvyn.io) for current pricing and to upgrade.
