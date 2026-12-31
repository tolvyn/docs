# Frequently Asked Questions

## Does TOLVYN read my prompts or responses?

Only while a call passes through, to forward it, apply your budgets and count what it used. TOLVYN does not log or keep the content of your prompts or AI responses.

For each call it records metadata: model, token counts, cost, attribution tags, latency, status code, the service tier, and the provider's ids of the request.

For the model's messages, reasoning and calls to your tools in an OpenAI Responses answer, it also stores hashes of their ids, of the answer's id and of the connection and model, the answer's output token count, and the size of each one's text. They are kept for about 30 days, or your plan's retention if that is shorter, so that a budget can count an item your code sends back by its id.

---

## What happens if TOLVYN goes down?

The SDKs support **fail-open mode** (enabled by default, and only active when a provider key is configured). If the proxy is unreachable, the SDK routes the request directly to the AI provider using your provider key — so your application keeps working.

```python
from tolvyn import OpenAI

client = OpenAI(
    tolvyn_api_key="tlv_live_YOUR_KEY",
    openai_api_key="sk-...",   # REQUIRED for fail-open; used only if the proxy is unreachable
    fail_open=True,            # default
)
```

Intentional governance responses (HTTP 4xx, e.g. a hard-budget 429 or a kill-switch 451) are **not** retried — only outages trigger fail-open. In proxy mode (no SDK), there is no automatic fallback. See [How TOLVYN Works → Fail-open](how-tolvyn-works.md#6-fail-open-behavior).

---

## How is my provider API key stored?

Encrypted at rest with AES-256-GCM under a server-side master key. Your tenant id and the provider name are bound into the ciphertext as additional authenticated data, so a stored key cannot be decrypted for a different tenant or a different provider. The original key is never returned after it is saved — not in the dashboard, not via the API. Only the proxy can decrypt it, in memory, when forwarding requests.

---

## Is my data isolated from other customers?

Yes. Tenant data is isolated at the database level using PostgreSQL row-level security (enforced in production), in addition to application-level tenant scoping. See [How TOLVYN Works → Tenant isolation](how-tolvyn-works.md#7-tenant-isolation--security).

---

## What latency does TOLVYN add?

Metering and ledger writes happen asynchronously, after your application already has the provider response. The proxy adds only the network hop to and from the TOLVYN server. We publish no figure for that hop: the only latency TOLVYN has measured is its own ledger-write path, not end-to-end proxy overhead, so measure it on your own traffic rather than planning around a number from us.

Every request records the split for you. `latency_tolvyn_ms` is the time before the provider had your request: TOLVYN's
own work, plus opening the connection to the provider and sending the request. `latency_provider_ms` is the provider's
time from then to its first byte. The dashboard's Requests page shows the first as **TOLVYN time**, with both on hover,
and the [request API](../reference/api.md#get-v1usagerequests) and CSV export return both. The first request with an API
key in each minute also includes checking the key, which can take a few hundred milliseconds.

---

## Which AI providers can I use?

**OpenAI**, **Anthropic**, **Google (Gemini)**, and **DeepSeek** — all verified end-to-end. Any model offered by these providers works automatically; you don't configure individual models. DeepSeek is OpenAI-compatible — see [Integration Modes → DeepSeek](../integration-modes.md#deepseek-openai-compatible).

**Not priced yet.** TOLVYN has no output price for `gemini-3-pro-image`, and no price for `gemini-3.1-flash-image`, `gemini-nano-banana-3` and `gemini-2.5-flash-image`. The cost of an image they make stays empty in your records. Budgets do count it: each call is held and charged at the highest rate any Google model can bill, so a hard budget may refuse a call it could have paid for. Set `maxOutputTokens` to hold less.

`gemini-3.1-flash-lite-image` and `gemini-nano-banana-2.1` have a price: all their output is priced at Google's image rate, so an answer that also holds text is recorded higher than Google bills it.

For a provider not yet supported, use that provider's SDK directly and email sales@tolvyn.io to request it.

---

## How do budgets work — what happens at the limit?

Budgets have **three** modes:

- **Soft** — alerts fire at threshold crossings; requests are never blocked.
- **Hard** — at the cap, the proxy returns HTTP 429 and the provider is never called.
- **Approval** — blocks like hard, but records a pending approval an administrator can grant for a bounded amount and time.

Periods reset automatically (daily / weekly / monthly). See [Budgets](../features/budgets.md). For *alerting without blocking*, see [Spend Quotas](../features/spend-quotas.md).

---

## Is metering exact?

For standard requests on priced models, yes — costs come from the provider's own usage report and are exact to the microdollar. A few cases currently **under-count** (never over-charge), and tiny costs can display as `$0.0000` due to rounding even though they were metered. The full, honest breakdown — and reconciliation as the backstop — is in [Metering Accuracy](../features/metering-accuracy.md).

---

## What is the tamper-evident ledger?

Each call TOLVYN records is appended to a SHA-256 hash-chained, HMAC-signed ledger, making any retroactive modification detectable — a tamper-evident audit trail for the AI spend that goes through TOLVYN. See [Tamper-Evident Ledger](../features/ledger.md) and [what can be missing](../features/ledger.md#what-can-be-missing).

---

## How is this different from just reading my provider invoice?

Your invoice tells you total spend. TOLVYN tells you which team, service, feature, agent, user, or end-customer drove each dollar; the cost trend over time (with anomaly alerts); whether each request was within budget at the time; and a verifiable, tamper-evident record — across OpenAI, Anthropic, Google, and DeepSeek in one place.

---

## Is there a free plan?

Yes — the **Free** plan includes 10,000 requests per month, no credit card required. Sign up at [app.tolvyn.io/signup](https://app.tolvyn.io/signup). See [How TOLVYN Works → Plans](how-tolvyn-works.md#9-plans).

---

## What models are supported?

All models offered by OpenAI, Anthropic, Google, and DeepSeek. You don't configure individual models — the model you pass is forwarded to the provider. To see the current priced model list:

```bash
tolvyn models
```

or `GET /v1/models`.
