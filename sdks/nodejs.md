# Node.js SDK

> **⚠️ UNVERIFIED AGAINST SOURCE.** This page documents behaviour we have not
> been able to check against the SDK's code. The fail-open description below is
> written to match the Go SDK, which *has* been verified
> ([Go SDK → Fail-open behavior](go.md#fail-open-behavior)); treat every claim
> here as a statement of intent until it is confirmed. If the two disagree, the
> Go page is the one that was read against source.
The `tolvyn` npm package wraps the official `openai`, `@anthropic-ai/sdk`, and `@google/generative-ai` SDKs so requests route through the TOLVYN proxy. Existing application code stays the same; you change the import and add a TOLVYN API key.

Current version: **1.0.16**.

---

## Installation

```bash
npm install tolvyn
```

The package declares hard dependencies on `openai ^4.63.0` and `@anthropic-ai/sdk ^0.20.0`. As of v1.0.6, `@google/generative-ai ^0.21.0` is an **optional `peerDependency`** — install it alongside `tolvyn` only if you need the `Google` client; OpenAI/Anthropic-only consumers can skip it to reduce bundle size.

The package ships both ESM and CJS builds. The `exports` field in `package.json` resolves to the right format based on your module system:

```json
"exports": {
  ".": {
    "import": "./dist/esm/index.js",
    "require": "./dist/cjs/index.js",
    "types": "./dist/cjs/index.d.ts"
  }
}
```

Node.js 18 or later is required (the SDK uses the built-in `fetch`).

---

## Quick start

```javascript
import { OpenAI } from 'tolvyn';

const client = new OpenAI({
  tolvynApiKey: 'tlv_live_aB3xK9mP2vQ8nF4hR7sT1uW5yE6dC0gJ',
});

const response = await client.chat.completions.create({
  model: 'gpt-6-luna',
  messages: [{ role: 'user', content: 'Hello' }],
});
console.log(response.choices[0].message.content);
```

Everything after construction is identical to the official `openai` package — streaming, tool use, batch all work unchanged.

---

## OpenAI

```javascript
import { OpenAI } from 'tolvyn';

const client = new OpenAI({
  tolvynApiKey: 'tlv_live_...',
  team: 'backend',
  service: 'summarizer',
  openAIApiKey: 'sk-...',   // used only for fail-open fallback
});

const response = await client.chat.completions.create({
  model: 'gpt-6-luna',
  messages: [{ role: 'user', content: 'Hello' }],
});
```

### TolvynOpenAIOptions

```typescript
interface TolvynOpenAIOptions extends Omit<ClientOptions, 'apiKey' | 'baseURL'> {
  tolvynApiKey?: string;
  proxyUrl?: string;
  team?: string;
  service?: string;
  feature?: string;
  agent?: string;
  user?: string;
  endCustomer?: string;
  failOpen?: boolean;
  openAIApiKey?: string;
}
```

`OpenAI` extends `OpenAIBase` (`openai`'s default export). All native `ClientOptions` except `apiKey` and `baseURL` pass through to the parent — `timeout`, `maxRetries`, `defaultQuery`, `fetch`, etc. all work. See [Timeouts and retries](#timeouts-and-retries).

---

## Anthropic

```javascript
import { Anthropic } from 'tolvyn';

const client = new Anthropic({
  tolvynApiKey: 'tlv_live_...',
  anthropicApiKey: 'sk-ant-...',   // used only for fail-open fallback
});

const response = await client.messages.create({
  model: 'claude-haiku-4-5',
  max_tokens: 1024,
  messages: [{ role: 'user', content: 'Hello' }],
});
console.log(response.content[0].text);
```

### TolvynAnthropicOptions

```typescript
interface TolvynAnthropicOptions extends Omit<ClientOptions, 'apiKey' | 'baseURL'> {
  tolvynApiKey?: string;
  proxyUrl?: string;
  team?: string;
  service?: string;
  feature?: string;
  agent?: string;
  user?: string;
  endCustomer?: string;
  failOpen?: boolean;
  anthropicApiKey?: string;
}
```

`Anthropic` extends `AnthropicBase` from `@anthropic-ai/sdk`.

---

## Google

```javascript
import { Google } from 'tolvyn';

const ai = new Google({ tolvynApiKey: 'tlv_live_...' });
const model = ai.getGenerativeModel({ model: 'gemini-3.5-flash' });

const result = await model.generateContent('Hello');
console.log(result.response.text());
```

### TolvynGoogleOptions

```typescript
interface TolvynGoogleOptions {
  tolvynApiKey?: string;
  proxyUrl?: string;
  team?: string;
  service?: string;
  feature?: string;
  agent?: string;
  user?: string;
  endCustomer?: string;
  failOpen?: boolean;
  googleApiKey?: string;
}
```

As of v1.0.6, the class is named `Google` in source (was `TolvynGoogle` internally before — stack traces and `constructor.name` now show `Google`). It extends `GoogleGenerativeAI`. `getGenerativeModel()` is overridden to inject the TOLVYN proxy URL and attribution headers on every call.

### Google differences from OpenAI / Anthropic

- The interface is **not** `Omit<ClientOptions, ...>` — Google's SDK does not expose a constructor options interface to extend, so `TolvynGoogleOptions` stands alone. A `timeout` goes in the second argument of `getGenerativeModel()` or of the call. See [Timeouts and retries](#timeouts-and-retries).
- The TOLVYN proxy URL is applied per-call by `getGenerativeModel()`, not stored as a base URL on the client. Multiple `Google` instances in the same process are safe — no global state.
- The TOLVYN API key is sent to Google's SDK and forwarded as `x-goog-api-key`. The TOLVYN proxy reads `x-goog-api-key` as a Bearer-auth fallback.

### Known Google limitations

- **Google fail-open works as of v1.0.6.** When `failOpen: true` and `googleApiKey` is set, the SDK wraps `generateContent` so proxy-unreachable errors retry against a direct `GoogleGenerativeAI` client. Unlike Python, the Node SDK is not constrained by process-global state — no warnings are emitted. Trigger conditions match OpenAI/Anthropic (see [Fail-open behavior](#fail-open-behavior)).

---

## DeepSeek (OpenAI-compatible)

Use the `DeepSeek` client. DeepSeek's API is OpenAI-compatible, so it is used exactly like `OpenAI`, and it already points at TOLVYN's DeepSeek proxy path.

```javascript
import { DeepSeek } from 'tolvyn'

const client = new DeepSeek({
  tolvynApiKey: 'tlv_live_...',
  deepSeekApiKey: 'sk-...',   // used only for fail-open fallback
})

const response = await client.chat.completions.create({
  model: 'deepseek-flash',
  messages: [{ role: 'user', content: 'Hello' }],
})
console.log(response.choices[0].message.content)
```

- Add your DeepSeek provider key in the **dashboard** (**Providers** → DeepSeek, at `/providers`); TOLVYN uses it when forwarding. `deepSeekApiKey` is only for fail-open, which goes straight to DeepSeek. Don't point the `OpenAI` client at the DeepSeek path: its fallback goes to OpenAI.
- **Served model:** DeepSeek may answer as a different model name than the one you sent (for example `deepseek-v4-flash`); usage shows the name DeepSeek reports, at that model's rate. The older names `deepseek-chat` and `deepseek-reasoner` still work.

---

## Constructor parameters

| Parameter | Type | Default | Description |
|---|---|---|---|
| `tolvynApiKey` | `string` | `undefined` (env: `TOLVYN_API_KEY`) | TOLVYN API key (`tlv_live_...` / `tlv_test_...`). Required — throws if neither argument nor env var is set. |
| `proxyUrl` | `string` | provider-specific default; env: `TOLVYN_PROXY_URL` | Override the proxy URL. Defaults: OpenAI `https://proxy.tolvyn.io/v1/proxy/openai/`, Anthropic `https://proxy.tolvyn.io/v1/proxy/anthropic/`, Google `https://proxy.tolvyn.io/v1/proxy/google` (no trailing slash). It must start with `https://`; `http://` is accepted only for `localhost`, `127.0.0.1` and `[::1]`. A host other than `proxy.tolvyn.io` prints a one-time warning, because your TOLVYN key and your prompts are sent to it. The SDK does not follow redirects from the proxy URL: a redirect is returned as an error. |
| `team` | `string` | `undefined` | Sent as `X-Tolvyn-Team`. |
| `service` | `string` | `undefined` | Sent as `X-Tolvyn-Service`. |
| `feature` | `string` | `undefined` | Sent as `X-Tolvyn-Feature`. |
| `agent` | `string` | `undefined` | Sent as `X-Tolvyn-Agent`. |
| `user` | `string` | `undefined` | Sent as `X-Tolvyn-User`. |
| `endCustomer` | `string` | `undefined` | Sent as `X-Tolvyn-End-Customer`. |
| `failOpen` | `boolean` | `true` | Enable automatic fallback to the provider direct when the proxy is unreachable. Requires a provider key. On `Google` it covers `generateContent`, `generateContentStream`, `countTokens`, `embedContent` and `batchEmbedContents`; a `startChat` session is not covered. |
| `openAIApiKey` | `string` | `undefined` (env: `OPENAI_API_KEY`) | Provider key for fail-open fallback. `OpenAI` only. Note the capitalization: `openAIApiKey` (camelCase with `AI` upper). |
| `anthropicApiKey` | `string` | `undefined` (env: `ANTHROPIC_API_KEY`) | Provider key for fail-open fallback. `Anthropic` only. |
| `googleApiKey` | `string` | `undefined` (env: `GOOGLE_API_KEY`) | Provider key — `Google` only. Currently stored but unused (see Google limitations). |
| Pass-through `ClientOptions` | various | various | For `OpenAI` and `Anthropic`, all native fields except `apiKey` and `baseURL` are forwarded to the parent constructor. Not supported on `Google`. |

Header values are only sent when the parameter is non-empty.

---

## Attribution headers

Six headers identify who and what made the request:

```javascript
const client = new OpenAI({
  tolvynApiKey: 'tlv_live_...',
  team: 'backend',
  service: 'invoice-summarizer',
  feature: 'summarize',
  agent: 'claude-code',
  user: 'alice@company.com',
  endCustomer: 'acme-corp',
});
```

Produces request headers:

```
X-Tolvyn-Team: backend
X-Tolvyn-Service: invoice-summarizer
X-Tolvyn-Feature: summarize
X-Tolvyn-Agent: claude-code
X-Tolvyn-User: alice@company.com
X-Tolvyn-End-Customer: acme-corp
```

All six are stripped by the TOLVYN proxy before the request is forwarded to OpenAI / Anthropic / Google.

---

## Fail-open behavior

Fail-open is enabled by default (`failOpen: true`). When the SDK cannot reach `proxy.tolvyn.io`, it retries the request directly against the provider using your provider key (for Google, requires v1.0.6+; earlier versions silently ignored `failOpen`). A message is written to `console.error`:

```
TOLVYN proxy unreachable — routing direct to OpenAI (fail-open)
```

### When fail-open triggers

Since 1.0.13, the SDK falls back to the provider direct only when TOLVYN was not reached, so the request cannot have been forwarded:

- the connection was refused, DNS failed, the TLS handshake failed, or connecting timed out;
- TOLVYN answered `503` with the header `X-Tolvyn-Unavailable: 1`, which it sends only when the request was not forwarded.

**Google:** from 1.0.15 the `Google` client tells a refused connection from a sent request by the connection attempt itself, without a separate check. The `503` header does not apply to it, and chat sessions and models from cached content do not fail open. A `baseUrl` you pass per call follows the same rules as the proxy URL.

### When fail-open does NOT trigger

- **A provider's own `503`**, passed back through TOLVYN without that header: it is returned to you. Retrying it direct would only move the call out of TOLVYN's metering.
- **Timeouts, resets and other errors after the request was sent**: TOLVYN may already have forwarded it, and a direct retry would be a second provider call that TOLVYN never meters.
- **A retry made by the client itself** (`maxRetries`, from 1.0.15): an earlier attempt may have been sent, so only a request's first attempt fails open. This needs `openai` 4.63.0 or later, which 1.0.15 requires.
- **Enforcement responses**: a kill switch (`451`) or a budget or quota limit (`429`).
- **Any other `4xx` or `5xx`**: returned to your code as-is.

### Configuration

Fail-open requires a provider key. Resolution order:

1. Explicit `openAIApiKey` / `anthropicApiKey` / `googleApiKey` option
2. Environment variable (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`)

If no provider key is configured, fail-open is a no-op and the original error propagates.

To disable fail-open and force every request through TOLVYN:

```javascript
const client = new OpenAI({
  tolvynApiKey: 'tlv_live_...',
  failOpen: false,
});
```

### Metering during fail-open

Requests that fall back to the provider directly **bypass the TOLVYN proxy**. They are not metered, not budget-checked, and not recorded in the ledger for that call. The dashboard shows no row for them. This is the trade-off: applications keep working during a TOLVYN outage at the cost of observability for affected requests.

### Note on Google

`failOpen` works on the `Google` class as of v1.0.10 (v1.0.6–v1.0.8 wrap `generateContent` only), provided `googleApiKey` is set: the SDK wraps `generateContent`, `generateContentStream`, `countTokens`, `embedContent` and `batchEmbedContents`, and a proxy-unreachable error retries against a direct `GoogleGenerativeAI` client.

**The one gap:** a chat session created with `startChat()` has separate plumbing and is **not** wrapped, so its calls fail instead of falling back.

---

## Environment variables

| Variable | Used for | Required |
|---|---|---|
| `TOLVYN_API_KEY` | Default `tolvynApiKey` when not passed explicitly | Yes (unless option is passed) |
| `TOLVYN_PROXY_URL` | Default `proxyUrl` override | No |
| `OPENAI_API_KEY` | Fail-open fallback for `OpenAI` | No |
| `ANTHROPIC_API_KEY` | Fail-open fallback for `Anthropic` | No |
| `GOOGLE_API_KEY` | Resolved but currently unused (Google fail-open not implemented) | No |

Sources: `client.ts`, `anthropic.ts`, `google.ts`.

---

## TypeScript usage

Types ship with the package. The exported option interfaces are importable:

```typescript
import { OpenAI, Anthropic, Google } from 'tolvyn';
import type {
  TolvynOpenAIOptions,
  TolvynAnthropicOptions,
  TolvynGoogleOptions,
} from 'tolvyn';

const opts: TolvynOpenAIOptions = {
  tolvynApiKey: process.env.TOLVYN_API_KEY,
  team: 'backend',
  service: 'summarizer',
};

const client = new OpenAI(opts);

const resp = await client.chat.completions.create({
  model: 'gpt-6-luna',
  messages: [{ role: 'user', content: 'Hello' }],
});

const text: string = resp.choices[0].message.content ?? '';
console.log(text);
```

The TOLVYN classes inherit all type information from the underlying `openai` / `@anthropic-ai/sdk` types — autocomplete, parameter typing, response shapes all work identically.

---

## ESM vs CJS

The package ships both module formats and is wired so the right one resolves based on the consumer's module system.

### ESM (`"type": "module"` in your `package.json`, or `.mjs` file)

```javascript
import { OpenAI } from 'tolvyn';
```

### CJS (default Node, or `.cjs` file)

```javascript
const { OpenAI } = require('tolvyn');
```

TypeScript with `"module": "commonjs"` or `"node16"`/`"nodenext"` works without configuration changes. Type declarations resolve via the `types` field.

---

## Timeouts and retries

From 1.0.16. Before it, every client stopped after 5 minutes in which nothing arrived, even with a longer `timeout`, and `OpenAI`, `Anthropic` and `DeepSeek` then sent the call again, up to twice.

`timeout` is in milliseconds. Set it longer than your slowest call.

| Client | Where you set `timeout` | If you do not |
|---|---|---|
| `OpenAI`, `Anthropic`, `DeepSeek` | on the client or for the call: the wait for the answer to begin | 10 minutes |
| `Google` | in the second argument of `getGenerativeModel()` or of the call: the whole call, a stream included | 5 minutes in which nothing arrives |

Once an answer has begun, `OpenAI`, `Anthropic` and `DeepSeek` end it after a silence longer than `timeout` by one second, and never before 5 minutes of silence. Connecting to TOLVYN is given up after 10 seconds, and the call then [fails open](#fail-open-behavior). With a `timeout` under 10 seconds, a connection that hangs ends in a timeout error instead, and does not fail open; a refused one still does. If you pass your own `fetch`, its limits apply. If you set a global dispatcher of your own (`setGlobalDispatcher`), it is used, but these limits replace its `headersTimeout` and `bodyTimeout`.

**A call that was sent and timed out is not sent again**, because the provider may still be working on it and bill it. To have it sent again, set `maxRetries` (on the client or for the call): each attempt is then a call of its own, recorded and charged to your budgets. Other failures are retried as the provider's own SDK does: up to twice for `OpenAI`, `Anthropic` and `DeepSeek`, never for `Google`. A retry after a connection that was lost once the call was sent can be billed twice. `maxRetries: 0` turns every retry off.

TOLVYN itself ends a call after some minutes, and a call you give up is charged to your budgets at the most it can have cost: see [Client timeouts](../features/metering-accuracy.md#client-timeouts).

---

## Version and changelog

| Version | Notes |
|---|---|
| 1.0.16 | Current. Your `timeout` decides how long a call may take, not the 5 minutes of Node.js's own `fetch`; on `Anthropic`, a `timeout` set on the client now takes effect; a call that was sent and timed out is sent again only if you set `maxRetries`. |
| 1.0.15 | A proxy URL must start with `https://` (`http://` only for localhost and loopback); redirects from the proxy are not followed; Google fail-open goes direct only when the request was never sent to TOLVYN, and its direct request carries no credentials from custom headers; a retry made by the client itself does not go direct; requires `openai` 4.63.0 or later. |
| 1.0.14 | Examples use current model names. |
| 1.0.13 | Fail-open fires only when TOLVYN was not reached (see [When fail-open triggers](#when-fail-open-triggers)); the direct request never carries an `X-Tolvyn-*` header. |
| 1.0.9 – 1.0.12 | Earlier releases; the [changelog](https://github.com/tolvyn/tolvyn-nodejs/blob/main/CHANGELOG.md) starts at 1.0.13. |
| 1.0.8 | Provider-aware fail-open — direct fallback uses the correct per-provider auth header and strips inbound TOLVYN auth; Google proxy URL double-slash fix. |
| 1.0.7 | Release with rewritten README. |
| 1.0.6 | Google fail-open functional; class renamed `TolvynGoogle` → `Google`; `@google/generative-ai` is now an optional peer dependency. |
| 1.0.5 | Fail-open URL composition fix; deduplicate `makeFailOpenFetch` so client.ts imports from failopen.ts; trailing slash on Google proxy URL. |
| 1.0.4 | OpenAI + Anthropic + Google. Node 18+. Dual ESM/CJS build. |

The Node SDK reached `1.0` ahead of the Python SDK (currently `0.1.7`) — the underlying provider SDKs (`openai`, `@anthropic-ai/sdk`) have stable APIs that gave Node a faster path to a stable public surface.

---

## See also

- [Integration Modes](../integration-modes.md) — SDK mode vs proxy mode trade-offs
- [Quickstart](../getting-started/quickstart.md) — end-to-end first request walkthrough
- [Migrate from OpenAI direct](../migration/from-openai-direct.md)
- [Python SDK](python.md) · [Go SDK](go.md)
