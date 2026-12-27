# Tamper-Evident Ledger

The ledger is TOLVYN's answer to the question: **how do I prove what my AI costs were on a specific date, to an auditor who doesn't trust my dashboard?**

When TOLVYN meters a request, it writes a record of it to a SHA-256 hash-chained, HMAC-signed ledger, in the same transaction. The chain is verifiable end-to-end at any time. Two kinds of metered request have no record: one whose ledger write failed, and one whose cost was not known when it ran, such as a model TOLVYN had no price for. Neither leaves a gap in the chain: see [What it does NOT prove](#what-it-does-not-prove). Tampering with any historical record breaks the chain at that point — detectably, without external consensus, in milliseconds.

This is what separates TOLVYN from "AI usage analytics." An analytics dashboard can be edited without a trace. A ledger record that is edited no longer matches its hash, and verification shows where. The one exception is someone who also holds the signing secret: see [HMAC signing](#hmac-signing).

---

## Why hash-chaining matters for AI governance

Three categories of question that traditional logs cannot answer:

- *"Did your finance team alter the spend numbers before the audit?"* — Application logs are mutable. They were designed for debugging, not financial evidence.
- *"Prove your March AI cost is exactly the value you billed to the customer."* — Aggregating from mutable logs is a sticky note, not an audit trail.
- *"Did anything go through after you stopped that team?"* — Each record says how its request went through: `allow`, or a `stop_` label for a call that only stops spending. A refused request has no record.

The TOLVYN ledger is built on the premise that AI spend has crossed the threshold where standard observability stops being adequate. When your AI bill is bigger than your CI/CD bill, you need financial-grade evidence.

---

## How it works

### Genesis block

Each tenant's chain begins with a synthetic predecessor: `previous_hash` of the **very first record** is `SHA-256(tenantID)` rendered as hex. The hash is taken over the tenant ID's **text form** — the ASCII bytes of the UUID string, hyphens included — not over the 16 raw bytes a UUID decodes to. A verifier that parses the UUID first will derive a different genesis and conclude the chain is broken. The genesis hash anchors the chain — verifying from sequence 1 requires re-deriving it:

```go
func genesisHash(tenantID string) string {
    h := sha256.Sum256([]byte(tenantID))
    return hex.EncodeToString(h[:])
}
```

Two tenants that happened to start with the same first proxied request would still produce different chains, because the genesis hashes differ.

### Record structure

Every ledger row's `record_hash` is `SHA-256` of a **canonical JSON serialization** of its fields, in an exact order. Records written since 2026-08-31 use **format 2**, with the 16 fields below. Older records use format 1: the same fields without `record_format_version` and `agent_id`, 14 in all. A chain can hold both, and each record is checked under its own format.

```json
{
  "record_format_version": 2,
  "tenant_id": "9f8d6a4e-2c33-4b1e-a3f0-21d8f2c4b5c1",
  "sequence_number": 1843,
  "previous_hash": "<hex of previous record_hash>",
  "request_id": "<UUID of the metered request>",
  "cost_microdollars": 8400,
  "hierarchy_path": "/backend/summarizer",
  "provider": "openai",
  "model_id": "gpt-4o-2024-08-06",
  "model_family": "gpt-4o",
  "modality": "text",
  "tokens_input": 120,
  "tokens_output": 35,
  "budget_status": "ok",
  "enforcement_action": "allow",
  "agent_id": null
}
```

**The block above is pretty-printed for reading. It is NOT the byte sequence that gets hashed.**
Getting this wrong is the single most common reason an independent verifier fails to reproduce our
hashes, so the canonical form is worth stating exactly:

- **No whitespace at all.** No newlines, no indentation, no space after `:` or `,`. The hashed bytes are one line. In format 2 it begins `{"record_format_version":2,"tenant_id":"…`; in format 1, `{"tenant_id":"…`.
- **Fields in the order shown**, which is the struct's declaration order — *not* alphabetical. Do not
  sort the keys. A JSON canonicalization library that sorts keys (RFC 8785/JCS, for one) will fail on
  every record.
- **`&`, `<` and `>` are escaped** as `\u0026`, `\u003c` and `\u003e`. This is Go's default HTML
  escaping in `encoding/json`, and it applies to string values such as `hierarchy_path`. A path like
  `/r&d/summarizer` is hashed as `/r\u0026d/summarizer`.
- **Every field of the record's format is always present**, including empty strings and zeros. Nothing is omitted. In format 2, `agent_id` is a string, or the JSON literal `null` when no agent applied.

Given those rules, `SHA-256` over the resulting bytes reproduces `record_hash` exactly.

### Hash chain

Each record stores the hash of the previous one. The chain looks like:

```
genesisHash(tenant_id) → record[1].record_hash → record[2].record_hash → ... → record[N].record_hash
                          ↑                       ↑
                          stored as record[2].previous_hash
                          stored as record[3].previous_hash
```

Any tampering with record `K` produces a new `record_hash[K]`. That breaks the chain because `record[K+1].previous_hash` no longer matches. Verification immediately flags the seam.

### HMAC signing

`record_hash` is then signed with `HMAC-SHA256` keyed on the signing secret:

```go
mac := hmac.New(sha256.New, secret)
mac.Write([]byte(recordHash))
hmacSignature := hex.EncodeToString(mac.Sum(nil))
```

The HMAC adds a second layer of defense: someone who can write to the database but cannot reach the server, where the secret lives, cannot forge a valid record. **It does not protect against someone with access to the server**, who holds the secret too. The SHA-256 chain catches accidental or external tampering; the HMAC catches tampering through the database alone.

The signing secret must be at least 32 bytes. The server refuses to start without it set.

### Advisory lock for sequence integrity

Sequence numbers must be gap-free per tenant for verification to work. Concurrent ledger appends for the same tenant could otherwise race and produce duplicates or gaps.

The fix: a per-tenant PostgreSQL advisory lock:

```go
lockKey := advisoryLockKey(tenantID)  // first 8 bytes of SHA-256(tenantID) as int64
if _, err := tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock($1)", lockKey); err != nil {
    return err
}
```

A per-tenant advisory lock serializes ledger appends for the same tenant **within each transaction**. The lock releases automatically on transaction commit or rollback. Across tenants, no contention — each tenant's chain has its own lock key.

This means a single tenant making 1,000 concurrent requests will have those 1,000 ledger appends serialized; cross-tenant traffic is unaffected.

---

## What goes in every record

From `recordPayload`:

| Field | Meaning |
|---|---|
| `record_format_version` | Which canonical form the hash covers: `1` or `2`. In format 2 it leads the hashed payload |
| `tenant_id` | Owner — RLS enforces visibility |
| `sequence_number` | Gap-free integer per tenant, starts at 1 |
| `previous_hash` | Hash of the prior record (or `genesisHash` for record 1) |
| `request_id` | UUID linking to the `requests` table |
| `cost_microdollars` | Exact cost as int64 — never a float |
| `hierarchy_path` | `/team/service[/agent]` for forensic drill-down |
| `provider` | `openai`, `anthropic`, `google`, `deepseek` |
| `model_id` | Exact model used (e.g. `gpt-4o-2024-08-06`) |
| `model_family` | Normalized family (e.g. `gpt-4o`) |
| `modality` | What the provider reported the request carried: `text`, or the non-text modalities joined by `+` (`audio`, `audio+image`). `text` also when the provider reports no per-modality counts, which is every provider but Google; `audio` for an OpenAI transcription, translation or text-to-speech call. Records written before November 2026 all read `text`, whatever the request carried: they are never rewritten, and each verifies as written. |
| `tokens_input` / `tokens_output` | Provider-reported counts. Tokens read from a provider's cache or written to one are not in `tokens_input`: the record's cost includes them, and the request itself holds their counts |
| `budget_status` | `ok`, `warning`, `exceeded` at request time |
| `enforcement_action` | `allow`, or `stop_batch`, `stop_response`, `stop_call` or `stop_live_session`; empty on the oldest records. See the note below |
| `agent_id` | Format 2 only: the agent attributed to the request, or `null` |

**A blocked request does not appear in the ledger at all.** The ledger is written only for a request
that was sent to the provider, and a budget or a kill switch refuses a request before that point — so
no row is created, and `enforcement_action` is never `block`. It is `allow` for every request but the
few that only stop spending: cancelling a batch job (`stop_batch`) or a background response
(`stop_response`), or hanging up a realtime call (`stop_call`) or a live session
(`stop_live_session`). Those carry their own label whether or not a budget or a kill switch applied,
because they are [the only calls that pass one](kill-switch.md#calls-that-still-pass).

Blocked requests are audited separately from this chain. If you need to prove that spend was
*prevented*, that evidence is in the enforcement audit trail, not here.

---

## Verification

`GET /v1/ledger/verify` walks the chain and re-derives every hash and HMAC. **It is available on every plan, to any signed-in user of the account.** Parameters:

| Param | Default | Description |
|---|---|---|
| `from_seq` | `1` | Lowest sequence to check |
| `to_seq` | current max | Highest sequence to check |

### Successful verification

```bash
curl https://api.tolvyn.io/v1/ledger/verify \
  -H "Authorization: Bearer <jwt>"
```

```json
{
  "valid": true,
  "records_checked": 18432
}
```

### Failed verification

```json
{
  "valid": false,
  "records_checked": 1042,
  "first_invalid_sequence": 1043,
  "reason": "seq 1043: record_hash mismatch (stored a1b2c3..., derived d4e5f6...)"
}
```

`first_invalid_sequence` is the exact sequence where the chain broke. `reason` gives one of:

- `sequence gap: expected N, got M` — a record is missing
- `seq N: previous_hash mismatch` — record `N` claims a prior hash that doesn't match record `N-1`'s `record_hash`
- `seq N: record_hash mismatch` — re-deriving from the stored payload produces a different hash (the payload was edited after insertion)
- `seq N: HMAC mismatch` — record_hash is consistent but the HMAC doesn't verify (signing key changed, or HMAC was forged with the wrong secret)

Anything other than `valid: true` means the chain has been compromised at or after `first_invalid_sequence`. Investigate immediately — at minimum, restore from a verified backup and rotate the signing secret.

---

## Exporting the ledger

`GET /v1/ledger?format=csv` streams the columns below to a CSV file. CSV export requires Starter or higher. A [read-only member](roles.md) can export only where an admin has turned on "Read-only members can export CSV"; otherwise it answers `403`.

```bash
curl "https://api.tolvyn.io/v1/ledger?format=csv&from=2026-05-01T00:00:00Z&to=2026-06-01T00:00:00Z" \
  -H "Authorization: Bearer <jwt>" \
  > tolvyn-ledger-2026-05.csv
```

Columns in the export:

```
sequence_number, created_at, request_id, provider, model_id, model_family,
cost_usd, hierarchy_path, budget_status, enforcement_action,
tokens_input, tokens_output, record_hash, previous_hash, hmac_signature
```

**The CSV cannot prove a record's hash on its own.** It does not carry `record_format_version`,
`agent_id`, `tenant_id` or `modality`, which are hashed, so an auditor cannot re-derive `record_hash`
from it. What it does show is continuity: each `previous_hash` equals the `record_hash` before it.

For independent proof, use a signed [evidence package](evidence-packages.md) (Scale and Enterprise):
it carries every hashed field and a standalone verifier. On other plans, `GET /v1/ledger/verify` checks
every hash and HMAC, but that means trusting TOLVYN's answer.

**Do not hand over the signing secret.** No check an auditor can run needs it.

The `hmac_signature` column is a *separate* control with a different purpose: it proves a record was
written by TOLVYN rather than forged by someone with direct database access. It is an internal
control, not auditor evidence. **There is one signing secret per deployment**, so anyone holding it
can mint a valid signature for any record of any tenant — which is exactly what an auditor must not
be able to do, and exactly why handing it over destroys the control it was meant to provide.

On the **Scale** and **Enterprise** plans a signed [evidence package](evidence-packages.md) is
available — the records, a signed manifest, and a standalone verifier the auditor runs themselves. It
requires no secret.

---

## What ledger integrity proves — and what it does NOT prove

### What it proves

- Every cost figure in the ledger is the value TOLVYN saw when the request was metered. It was not changed retroactively.
- **Within the range you verify, the sequence is contiguous** — nothing was inserted between two records, and nothing was removed from inside the range. Sequence numbers are the check: a gap means a record that once existed is gone, and verification reports it. Note the scope — this is a statement about the range verified, not about the chain as a whole. See *What it does NOT prove*.
- The cost and attribution of each recorded request were written when that request finished. Blocked requests are not in this chain (see *What goes in every record*), and some calls can be missing (see [What can be missing](#what-can-be-missing)).
- The total cost over any time range can be computed from the verified ledger and is **mathematically equivalent** to the sum of `cost_microdollars` across those records.

### What it does NOT prove

- **The content of prompts or responses.** TOLVYN does not store prompt or response text. The ledger proves what model was called and what it cost, not what was said.
- **That the provider's invoice matches.** TOLVYN's view is the proxy's view. Requests that bypassed the proxy never reach the ledger. Use [Reconciliation](reconciliation.md) to spot-check against provider invoices.
- **The fairness of provider pricing.** The ledger records what TOLVYN was told the cost was at the time of metering, using prices in effect at that moment. It does not validate whether the provider charged correctly.
- **That the signing secret was never leaked.** Rotation invalidates the HMAC of all prior records (they no longer verify with the new secret). Don't rotate the signing secret without an explicit re-signing plan, or you destroy your own audit trail.
- **That the ledger is COMPLETE.** This is the limit most easily read past. A verified chain proves
  the records you hold were not altered and that they follow one another. It cannot prove none is
  missing from before the range you verified: a record removed from the *start* of a chain leaves no
  gap between two survivors, only a chain that begins later than it once did.
- **That every metered request produced a record.** The ledger append runs in a savepoint inside the
  metering transaction. If it fails, the savepoint rolls back alone and the transaction still commits
  — so the request is metered and charged while its ledger record is never written. The failure is
  logged and alerted rather than silent, but **it leaves no trace in the chain**: sequence numbers are
  allocated from the highest existing record at insert time, so a rolled-back append consumes no
  number and the next record takes the one it would have used. There is no gap for verification to
  find. A verified chain therefore proves that the records you hold are intact and consecutive; it does not prove that a record was written for every request you were billed for. A request whose cost was not known when it ran has no record either, because a record cannot hold an unknown cost. None is added later, even once TOLVYN has the price. The request itself is on the Requests page, marked `unpriced`, and your budgets are charged for it.
- **Attribution is not kept indefinitely.** Ledger records are kept; the attribution fields on old requests are
  redacted at the plan's window — see [Retention and the verified
  range](#retention-and-the-verified-range).

---

## What can be missing

A call that goes through TOLVYN is recorded once it finishes. These can leave no record, though the provider may still
charge for them:

- **A crash.** If TOLVYN or its database fails while a call is open, or just as it ends, that call may not be recorded.
- **A call cut short.** A call that was sent and then cut before its answer, by TOLVYN's time limit, by a restart or because
  your application stopped waiting, is on the Requests page with no cost, and has no ledger record. See
  [A call that is cut before its answer](metering-accuracy.md#a-call-that-is-cut-before-its-answer).
- **SDK fail-open.** When a TOLVYN SDK cannot reach TOLVYN and you gave it a provider key, it sends the call straight to the
  provider. TOLVYN never sees that call. See [Integration modes](../integration-modes.md).

[Reconciliation](reconciliation.md) compares TOLVYN's total with your provider's invoice, and shows a gap.

---

## Retention and the verified range

Ledger records are not deleted by retention, and neither are request rows. Each plan has a data
retention window, and a nightly pass **redacts** requests older than that window in place:

| Plan | Retention window |
|---|---|
| Free | 7 days |
| Starter | 30 days |
| Growth | 90 days |
| Scale | 365 days |
| Enterprise | Set by contract |

What redaction clears on a request past its window: `tolvyn_user`, `tolvyn_end_customer`,
`agent_name`, `feature_tag`, `service_name`, `team_id`, `agent_id`, `tags`, the hierarchy path and the provider's two
ids of the request —
and it stamps `redacted_at`. What remains: the request row itself with its model, token counts,
cost, latency, status code and timestamp, and every ledger record, untouched. The chain therefore
keeps its full sequence range and verifies end to end regardless of the window; what ages out is
the ability to attribute old spend to a user, end customer, agent, feature, service or team, not
the record of the spend. Redaction is irreversible and happens at the window, not after a grace
period.

An amount a person [entered for a cut call](metering-accuracy.md#correct-the-charge) is kept with the request, with who
entered it and when. The reason they gave is kept until the account is deleted, not only for the window.

**THIS IS ENFORCED BY THE SCHEMA, NOT BY POLICY, AND THAT IS THE PART TO RELY ON.**
`ledger_records.request_id REFERENCES requests(id)` carries `NO ACTION`, so a surviving ledger row
*blocks* the deletion of its request with a foreign-key violation. Keeping the ledger while deleting
requests is not something the database will do. `ON DELETE SET NULL` is not an alternative either:
`request_id` is one of the fields inside the hashed payload, so nulling it would change
`record_hash` on every affected record. Redaction in place is the only mechanism that satisfies both
an erasure obligation and the chain.

**And the design is the way it is because the alternative was tried and broke evidence.** The
previous scheme hard-deleted, oldest-first — which severs a chain *at its start*, leaving no
surviving predecessor to anchor against. Verification then reports `previous_hash mismatch` on a
chain that is otherwise perfect: the same string real tampering produces. A customer saw a failure
on intact evidence. Redaction exists so that cannot happen again.

**What the ledger holds, precisely.** `ledger_records` holds no prompts, no responses and no
end-user identity: the `X-Tolvyn-User` and `X-Tolvyn-End-Customer` values never reach it. It is
not content-free, though. Its hash covers `hierarchy_path`, which includes the **service name** you
send in `X-Tolvyn-Service`, and — for records written since ledger format v2 — `agent_id`, the
**agent name** from `X-Tolvyn-Agent` or the API key. Those two values are kept for the life of the
chain, because removing them would break every affected hash. Redaction clears everything else
identifying, including the same service and agent values on the request record.

If your service or agent names could identify a person, use neutral identifiers (for example
`svc-billing`, `agent-7`) rather than names or email addresses.

**Two consequences worth planning around.** If you must retain records for a fixed period — whatever
your regulator, auditor or contracts require — pick a plan whose window covers it, and check the
number above against your own obligation rather than assuming the default is enough. And upgrading a
plan does not restore attribution that has already been redacted: a longer window applies from the
point you have it, not retroactively. Export before attribution ages out if you need to hold it longer; the
ledger CSV export is available from **Starter** up, and signed evidence packages on **Scale** and
**Enterprise**.

---

## Compliance use cases

### Audit evidence

For your own external audit (for example SOC 2, ISO 27001 or a financial audit): on Scale and Enterprise, give the auditor a
signed [evidence package](evidence-packages.md). It bundles the records, a signed manifest and a
standalone verifier, so the auditor verifies independently, without trusting your dashboard. On other
plans, the ledger CSV shows the chain links for the period, and `GET /v1/ledger/verify` reports the
result of TOLVYN's own check, which is not independent. **The signing secret is not part of what you
hand over.**

The audit period does **not** have to fit inside your plan's [retention
window](#retention-and-the-verified-range). Retention never deletes a ledger record, so the chain
and every cost in it are exportable and verifiable for any period in the account's life. What the
window governs is **attribution**: past it, a request no longer says which user, end customer,
agent, feature, service or team it belonged to. An audit of *what was spent and whether the record
is intact* is unaffected; an audit that must attribute spend to a team or a customer needs a plan
whose window covers the period.

### CFO reporting

When the CFO asks "did we really spend $12K on AI in March?", run `GET /v1/ledger/verify` for March's sequence range. If `valid: true`, the sum of `cost_microdollars` in that range is what the ledger recorded for March, unaltered (see [HMAC signing](#hmac-signing) for the one exception). It leaves out requests that had no known cost when they ran: for March, the Requests page says how many are still unpriced, and the Overview page how many were priced later. Use [Reconciliation](reconciliation.md) to compare your requests' cost with an OpenAI, Anthropic or Google invoice.

### Incident response

When something looks wrong on the dashboard, run a chain verification first. If the chain is valid, the costs in the ledger were not altered. The dashboard's totals come from your requests, not from the ledger, so compare the two for the same period. If they agree, look next at metering, pricing, or a call that was never recorded. If they differ, look first for requests priced after they ran, which have no ledger record.

If verification reports invalid, check *which kind* of failure it is before concluding anything about
your data:

- **A `previous_hash` mismatch on the first record of the range.** This one is real too. A range may start anywhere in the chain: verification reads the record just before it and checks the first record against that one's hash. A mismatch means the record before the range is missing or altered, or the first record is. Retention never deletes a ledger record, so it is not one that expired. Verify again from sequence 1 to find where the chain first breaks. To check the records after a missing one, start **one sequence number above the first record that follows it**: if that passes, those are intact, but the missing record still needs an explanation.
- **A mismatch in the middle of the range, or a sequence gap.** This one is real. Something altered or
  removed records that should be there. Restore from backup and investigate.

### Customer audit

To report one customer's AI usage, export the ledger CSV and keep that customer's rows, by `hierarchy_path` or by matching `request_id` to your requests for that `X-Tolvyn-End-Customer`. Such a slice is a report, not proof. The customer cannot verify it: the records between its rows are missing, so the links do not join, and the CSV does not carry every hashed field. A signed [evidence package](evidence-packages.md) (Scale and Enterprise) can be verified independently, but it holds every record of your account for the period, your other customers' included. Give it to an auditor, not to one customer.

---

## Operational notes

- **The ledger is not a queue.** Records are inserted synchronously inside the request's metering
  transaction. There is no separate "ledger lag" — the ledger row is written in the same transaction
  as the request it describes. Three caveats on reading that as a strict one-to-one pairing.
  **Retention does NOT break it**, and that is worth saying because an earlier version of this page
  said the opposite: the nightly pass redacts `requests` in place and never touches
  `ledger_records`, so every ledger row keeps a live reference to a real request row for the life of
  the account. **A ledger row attests that a request was metered, not that it completed:** a
  response stream truncated partway — by a provider reset or a timeout — is metered on the bytes
  that arrived and produces a record indistinguishable from a complete one. **And the ledger append
  can fail on its own without failing the request:** it runs inside a savepoint, and if the append
  errors — an advisory-lock failure, a database error — the savepoint is rolled back, the failure is
  logged and alerted, and the surrounding transaction still commits. The request is metered and
  charged; the ledger record for it does not exist. See [what it does NOT
  prove](#what-ledger-integrity-proves--and-what-it-does-not-prove).
- **The chain survives row-level security** because ledger appends run within the tenant-scoped transaction context. Cross-tenant reads are still blocked.
- **Backups must be physical, point-in-time, or logical with `pg_dump --no-data --schema-only` plus `pg_dump --data-only --table=ledger_records`.** Avoid tools that re-order rows during export — the SQL primary key on `sequence_number` is unique but verification walks in `sequence_number ASC` order, so any inserter that doesn't preserve order can break verification.
- **Don't manually edit the `ledger_records` table.** The application enforces RLS, advisory locks, and atomic inserts. Direct SQL bypasses all of that and almost certainly breaks the chain.

---

## See also

- [Reconciliation](reconciliation.md) — spot-check the ledger against provider invoices
- [Budgets](budgets.md) — what `budget_status` and `enforcement_action` reflect
- [Evidence Packages](evidence-packages.md) — hand a signed, independently verifiable slice of the chain to an auditor
- [API Reference: Ledger](../reference/api.md#ledger)
