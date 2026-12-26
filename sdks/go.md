# Go SDK

The `tolvyn-go` module wraps the official `github.com/openai/openai-go`, `github.com/anthropics/anthropic-sdk-go`, and `github.com/google/generative-ai-go` clients so requests route through the TOLVYN proxy. Existing code stays the same; you change the constructor and add a TOLVYN API key.

Current published tag: **v0.1.7**. If you use an earlier one, update: with fail-open on, it stops waiting for an answer after 30 seconds, and its OpenAI, Anthropic and DeepSeek clients then send the call again, up to twice; [each one is charged to your budgets](../features/metering-accuracy.md#client-timeouts).

---

## Installation

The module is split into per-provider sub-packages so you only pull in the official SDKs you actually use:

```bash
go get github.com/tolvyn/tolvyn-go/openai
go get github.com/tolvyn/tolvyn-go/anthropic
go get github.com/tolvyn/tolvyn-go/google
```

Go 1.21 or later is required (`go.mod` declares `go 1.21`).

The underlying provider SDKs pinned in `go.mod`:
- `github.com/openai/openai-go v0.1.0-alpha.62`
- `github.com/anthropics/anthropic-sdk-go v0.2.0-alpha.8`
- `github.com/google/generative-ai-go v0.18.0`

The OpenAI and Anthropic SDKs are alpha — their public APIs may change.

---

## Quick start

```go
package main

import (
    "context"
    "fmt"

    oai "github.com/openai/openai-go"
    tolvyn "github.com/tolvyn/tolvyn-go"
    tolvynopenai "github.com/tolvyn/tolvyn-go/openai"
)

func main() {
    client := tolvynopenai.NewClient(tolvyn.ClientOptions{
        TolvynAPIKey: "tlv_live_aB3xK9mP2vQ8nF4hR7sT1uW5yE6dC0gJ",
    })

    resp, err := client.Chat.Completions.New(context.Background(), oai.ChatCompletionNewParams{
        Model: oai.F("gpt-6-luna"),
        Messages: oai.F([]oai.ChatCompletionMessageParamUnion{
            oai.ChatCompletionUserMessageParam{
                Role: oai.F(oai.ChatCompletionUserMessageParamRoleUser),
                Content: oai.F([]oai.ChatCompletionContentPartUnionParam{
                    oai.ChatCompletionContentPartTextParam{
                        Text: oai.F("Hello"),
                        Type: oai.F(oai.ChatCompletionContentPartTextTypeText),
                    },
                }),
            },
        }),
    })
    if err != nil {
        panic(err)
    }
    fmt.Println(resp.Choices[0].Message.Content)
}
```

The verbosity comes from the alpha `openai-go` SDK, not from TOLVYN. Once the SDK reaches a stable release this will simplify.

---

## OpenAI

```go
import (
    tolvyn "github.com/tolvyn/tolvyn-go"
    tolvynopenai "github.com/tolvyn/tolvyn-go/openai"
)

client := tolvynopenai.NewClient(tolvyn.ClientOptions{
    TolvynAPIKey:   "tlv_live_...",
    ProviderAPIKey: "sk-...",          // used for fail-open fallback
    Team:           "backend",
    Service:        "summarizer",
})
```

### Constructor signature

```go
func NewClient(opts tolvyn.ClientOptions) *Client

// Convenience: read TOLVYN_API_KEY and OPENAI_API_KEY from env.
func NewClientFromEnv() *Client
```

`Client` embeds `*openai.Client` from the alpha `openai-go` SDK, so every method on the official client is available unchanged.

---

## Anthropic

```go
import (
    tolvyn "github.com/tolvyn/tolvyn-go"
    tolvynanthropic "github.com/tolvyn/tolvyn-go/anthropic"
)

client := tolvynanthropic.NewClient(tolvyn.ClientOptions{
    TolvynAPIKey:   "tlv_live_...",
    ProviderAPIKey: "sk-ant-...",      // used for fail-open fallback
})
```

### Constructor signature

```go
func NewClient(opts tolvyn.ClientOptions) *Client
func NewClientFromEnv() *Client
```

`Client` embeds `*anthropic.Client` from `anthropic-sdk-go`. The SDK sets the required `anthropic-version: 2023-06-01` header automatically.

---

## Google

```go
import (
    "context"

    tolvyn "github.com/tolvyn/tolvyn-go"
    tolvyngoogle "github.com/tolvyn/tolvyn-go/google"
)

ctx := context.Background()
client, err := tolvyngoogle.NewClient(ctx, tolvyn.ClientOptions{
    TolvynAPIKey: "tlv_live_...",
})
if err != nil {
    panic(err)
}
defer client.Close()
```

### Constructor signature

Unlike OpenAI and Anthropic, Google requires a `context.Context` and returns an error (the official `genai.NewClient` does both):

```go
func NewClient(ctx context.Context, opts tolvyn.ClientOptions) (*Client, error)
func NewClientFromEnv(ctx context.Context) (*Client, error)
```

`Client` embeds `*genai.Client`. Use methods like `client.GenerativeModel("gemini-3.5-flash")` exactly as you would on the official SDK.

### Known Google limitations

- **Fail-open.** With `ProviderAPIKey` set and `DisableFailOpen` false, the Google client is built with the same fail-open transport as the others (see [Fail-open behavior](#fail-open-behavior)).

---

## ClientOptions

All three sub-packages share the same `tolvyn.ClientOptions` struct.

| Field | Type | Default | Description |
|---|---|---|---|
| `TolvynAPIKey` | `string` | `""` (env: `TOLVYN_API_KEY`) | TOLVYN API key (`tlv_live_...` / `tlv_test_...`). Required — process exits via `log.Fatal` if also unset (see note below). |
| `ProxyURL` | `string` | provider-specific default; env: `TOLVYN_PROXY_URL` | Override the proxy URL. Defaults: `https://proxy.tolvyn.io/v1/proxy/openai/`, `.../anthropic/`, `.../google/`. `Defaults()` automatically appends a trailing `/` if missing. It must start with `https://`; `http://` is accepted only for `localhost`, `127.0.0.1` and `[::1]`. A host other than `proxy.tolvyn.io` logs a one-time warning, because your TOLVYN key and your prompts are sent to it. No client the SDK builds follows a redirect, and TOLVYN headers go only to the proxy's host. |
| `Team` | `string` | `""` | Sent as `X-Tolvyn-Team`. |
| `Service` | `string` | `""` | Sent as `X-Tolvyn-Service`. |
| `Feature` | `string` | `""` | Sent as `X-Tolvyn-Feature`. |
| `Agent` | `string` | `""` | Sent as `X-Tolvyn-Agent`. |
| `User` | `string` | `""` | Sent as `X-Tolvyn-User`. |
| `EndCustomer` | `string` | `""` | Sent as `X-Tolvyn-End-Customer`. |
| `DisableFailOpen` | `bool` | `false` (fail-open enabled) | The zero value enables fail-open — matching Python and Node defaults. Set to `true` to force all requests through TOLVYN. |
| `ProviderAPIKey` | `string` | `""`; env: `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GOOGLE_API_KEY` (selected per sub-package) | Generic provider key used for fail-open fallback. **Note:** this is a single generic field, not separate `OpenAIAPIKey` / `AnthropicAPIKey` fields like other language SDKs. Each sub-package's `Defaults()` reads the appropriate env var if this field is empty. |

Header values are only sent when the corresponding field is non-empty.

### DisableFailOpen zero-value behavior

The boolean defaults to its Go zero value, `false`. That zero value means **fail-open is enabled** when `ProviderAPIKey` is also set. This was a deliberate rename in v0.1.1 — the previous field name `FailOpen bool` had the wrong zero-value semantic (a fresh `ClientOptions{}` would have `FailOpen: false`, disabling the feature).

| `DisableFailOpen` | `ProviderAPIKey` | Behavior |
|---|---|---|
| `false` (zero) | `"sk-..."` | Fail-open enabled |
| `false` (zero) | `""` | No fail-open (no key to fall back with); proxy errors surface |
| `true` | (any) | Fail-open disabled; proxy errors surface |

### `TolvynAPIKey` fatal note

If neither the `TolvynAPIKey` field nor the `TOLVYN_API_KEY` environment variable is set, `ClientOptions.Defaults()` calls `log.Fatal("tolvyn: TolvynAPIKey is required (set TOLVYN_API_KEY env var)")` — a clean error message, no stack trace, and the process exits. As of v0.1.3, this replaces the earlier `panic`. The `NewClient` signature is unchanged for backwards compatibility, so always set the key before calling `NewClient`.

---

## DeepSeek (OpenAI-compatible)

Use the `deepseek` sub-package (`github.com/tolvyn/tolvyn-go/deepseek`). DeepSeek's API is OpenAI-compatible, so its client is used exactly like the OpenAI one, and it already points at TOLVYN's DeepSeek proxy path.

```go
client := deepseek.NewClient(tolvyn.ClientOptions{
    TolvynAPIKey:   "tlv_live_...",
    ProviderAPIKey: "sk-...", // used only for fail-open fallback
})

resp, err := client.Chat.Completions.New(context.Background(), oai.ChatCompletionNewParams{
    Model: oai.F(oai.ChatModel("deepseek-flash")),
    Messages: oai.F([]oai.ChatCompletionMessageParamUnion{
        oai.ChatCompletionUserMessageParam{
            Role: oai.F(oai.ChatCompletionUserMessageParamRoleUser),
            Content: oai.F([]oai.ChatCompletionContentPartUnionParam{
                oai.ChatCompletionContentPartTextParam{
                    Text: oai.F("Hello"),
                    Type: oai.F(oai.ChatCompletionContentPartTextTypeText),
                },
            }),
        },
    }),
})
```

- Use `oai.ChatModel("deepseek-flash")` (a plain string cast) since there is no named constant for it.
- Add your DeepSeek provider key in the **dashboard** (**Providers** → DeepSeek, at `/providers`); TOLVYN uses it when forwarding. `ProviderAPIKey` (or `DEEPSEEK_API_KEY`) is only for fail-open, which goes straight to DeepSeek. Don't point the OpenAI client at the DeepSeek path: its fallback goes to OpenAI.
- **Served model:** DeepSeek may answer as a different model name than the one you sent (for example `deepseek-v4-flash`); usage shows the name DeepSeek reports, at that model's rate. The older names `deepseek-chat` and `deepseek-reasoner` still work.

---

## Attribution headers

Six headers identify who and what made the request:

```go
client := tolvynopenai.NewClient(tolvyn.ClientOptions{
    TolvynAPIKey: "tlv_live_...",
    Team:         "backend",
    Service:      "invoice-summarizer",
    Feature:      "summarize",
    Agent:        "claude-code",
    User:         "alice@company.com",
    EndCustomer:  "acme-corp",
})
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

The TOLVYN proxy strips all six before forwarding the request upstream.

---

## Fail-open behavior

Fail-open is enabled by default for OpenAI and Anthropic clients when `ProviderAPIKey` is set. When the proxy is unreachable, the SDK retries the request directly against the provider using that key.

### When fail-open triggers

Since v0.1.5, the SDK falls back to the provider direct only when TOLVYN was not reached, so the request cannot have been forwarded:

- the dial failed (refused, unreachable, or timed out while connecting), DNS failed, or the TLS handshake failed (`tolvyn.ProxyNotReached`);
- TOLVYN answered `503` with the header `X-Tolvyn-Unavailable: 1`, which it sends only when the request was not forwarded (`tolvyn.IsTolvynUnavailable`).

`tolvyn.IsProxyError` and `tolvyn.ShouldNotFailOpen` are still exported but deprecated; the transport no longer uses them.

### When fail-open does NOT trigger

- **A provider's own `503`**, passed back through TOLVYN without that header: it is returned to you. Retrying it direct would only move the call out of TOLVYN's metering.
- **Timeouts, resets and other errors after the request was sent**: TOLVYN may already have forwarded it, and a direct retry would be a second provider call that TOLVYN never meters.
- **A retry made by the provider SDK itself** (from v0.1.6): an earlier attempt may have been sent, so only a request's first attempt fails open.
- **Enforcement responses**: a kill switch (`451`) or a budget or quota limit (`429`).
- **Any other `4xx` or `5xx`**: returned to your code as-is.

Fail-open also does nothing at all when `ProviderAPIKey` is empty: the request's error or response is returned as it is.

The proxy URL rule holds for every URL a client sends to, including a base URL you pass per request (`option.WithBaseURL`), from v0.1.6.

### Fallback URL composition

Unlike the Python and Node SDKs, the Go SDK **strips the `/v1/proxy/{provider}` prefix from the request path** before building the fallback URL:

```go
path := req.URL.Path
for _, prefix := range []string{"/v1/proxy/openai", "/v1/proxy/anthropic", "/v1/proxy/google"} {
    if strings.HasPrefix(path, prefix) {
        path = path[len(prefix):]
        break
    }
}
fallbackURL := strings.TrimSuffix(t.providerURL, "/") + "/" + strings.TrimPrefix(path, "/")
```

This produces correct fallback URLs for Anthropic (where the underlying SDK already builds paths like `/v1/messages`).

**As of v0.1.2, OpenAI fail-open produces the correct URL** (`https://api.openai.com/v1/chat/completions`). The `providerDirectURL` constant was corrected so the path-strip + URL composition yields a valid OpenAI endpoint. Anthropic was unaffected (its native paths already include `/v1/`).

### Metering during fail-open

Requests that fall back to the provider directly **bypass the TOLVYN proxy**. They are not metered, not budget-checked, and not recorded in the ledger for that call. The dashboard shows no row.

The fallback request also has its **`X-Tolvyn-*` attribution headers stripped**
before it is sent — they are meaningless to the provider — so a fallen-back call
carries no team, service, user, feature, agent or end-customer tag anywhere.

Nothing reports the request afterwards. There is no queue, no beacon and no
reconciliation: spend during a TOLVYN outage is permanently invisible to TOLVYN,
and your caller sees an ordinary success with no indication that metering was
skipped.

### Disabling fail-open

```go
client := tolvynopenai.NewClient(tolvyn.ClientOptions{
    TolvynAPIKey:    "tlv_live_...",
    DisableFailOpen: true,
})
```

---

## Environment variables

`ClientOptions.Defaults()` reads these:

| Variable | Used for | Required |
|---|---|---|
| `TOLVYN_API_KEY` | Fills `TolvynAPIKey` if the field is empty | Yes — process exits via `log.Fatal` if also unset |
| `TOLVYN_PROXY_URL` | Fills `ProxyURL` if the field is empty | No |
| `OPENAI_API_KEY` | Fills `ProviderAPIKey` for the openai sub-package | No |
| `ANTHROPIC_API_KEY` | Fills `ProviderAPIKey` for the anthropic sub-package | No |
| `GOOGLE_API_KEY` | Fills `ProviderAPIKey` for the google sub-package (currently unused — see Google limitations) | No |

The selection of which env var maps to `ProviderAPIKey` is done by each sub-package: `openai.NewClient` calls `opts.Defaults("OPENAI_API_KEY", ...)`, anthropic uses `"ANTHROPIC_API_KEY"`, google uses `"GOOGLE_API_KEY"`.

---

## Context usage

The Go SDK follows standard Go conventions:

```go
ctx := context.Background()
// or with a deadline, longer than your slowest call:
ctx, cancel := context.WithTimeout(context.Background(), 25*time.Minute)
defer cancel()

resp, err := client.Chat.Completions.New(ctx, params)
```

The TOLVYN wrapper does not consume or override the context — it is passed straight through to the underlying SDK. Cancellation, deadlines, and request-scoped values all propagate.

A deadline that ends a call before its answer comes does not undo the call: the provider may still bill it, and your budgets are charged the most it can have cost. TOLVYN itself ends a call after 21 minutes when it is streamed; when it is not, after 11 minutes, or 16 for OpenAI. See [Client timeouts](../features/metering-accuracy.md#client-timeouts).

Google's `NewClient` requires a context at construction time because `genai.NewClient` does:

```go
ctx := context.Background()
client, err := tolvyngoogle.NewClient(ctx, tolvyn.ClientOptions{
    TolvynAPIKey: "tlv_live_...",
})
defer client.Close()
```

---

## `NewClientFromEnv` convenience constructors

Each sub-package exposes a zero-argument convenience that reads everything from environment variables:

```go
import (
    tolvynopenai "github.com/tolvyn/tolvyn-go/openai"
    tolvynanthropic "github.com/tolvyn/tolvyn-go/anthropic"
    tolvyngoogle "github.com/tolvyn/tolvyn-go/google"
)

oaiClient := tolvynopenai.NewClientFromEnv()        // reads TOLVYN_API_KEY, OPENAI_API_KEY
anthClient := tolvynanthropic.NewClientFromEnv()    // reads TOLVYN_API_KEY, ANTHROPIC_API_KEY
googClient, err := tolvyngoogle.NewClientFromEnv(context.Background())  // requires ctx
```

These are equivalent to passing the corresponding env vars into `NewClient`. Attribution headers (team, service, etc.) can't be set this way — use `NewClient` with explicit options when you need them.

---

## Google notes (vs. Python and Node)

The Go Google sub-package is closer to OpenAI/Anthropic in shape than the Python/Node Google clients:

- Each `Client` instance has its own HTTP transport — **no process-wide global state** (unlike the Python Google SDK, which calls `genai.configure()` globally).
- `Client` embeds `*genai.Client` directly. All `genai` methods (`GenerativeModel`, `ListModels`, etc.) are available without forwarding.
- `Close()` is exposed (from the embedded `*genai.Client`) — call `defer client.Close()` to release resources.

**As of v0.1.3, Google fail-open is implemented.** When `ProviderAPIKey` is set and `DisableFailOpen` is false, the Google sub-package uses `tolvyn.NewFailOpenTransport` (same machinery as OpenAI/Anthropic) and falls back to `https://generativelanguage.googleapis.com/` if the proxy is unreachable.

---

## Version and changelog

| Version | Notes |
|---|---|
| v0.1.7 | Current. The client sets no limit on how long an answer may take to begin; before, with fail-open on, it stopped waiting after 30 seconds and the call was sent up to three times. |
| v0.1.6 | A proxy URL must start with `https://` (`http://` only for localhost and loopback); redirects from the proxy are not followed; a retry made by the provider SDK itself does not go direct. See the [changelog](https://github.com/tolvyn/tolvyn-go/blob/main/CHANGELOG.md). |
| v0.1.5 | Fail-open fires only when TOLVYN was not reached (`tolvyn.ProxyNotReached`, `tolvyn.IsTolvynUnavailable`); the direct retry replays the body, sends the provider's Host and no `X-Tolvyn-*` header; new `deepseek` package. |
| v0.1.4 | Provider-aware fail-open — direct fallback uses the correct per-provider auth header and strips inbound TOLVYN auth so the TOLVYN key is never sent to a provider. |
| v0.1.3 | Google fail-open transport; `Defaults()` uses `log.Fatal` instead of `panic`; trailing-slash audit. |
| v0.1.2 | OpenAI fail-open URL fix; `Version` constant updated; `BoolPtr` removed. |
| v0.1.1 | Renamed `FailOpen bool` → `DisableFailOpen bool` so the zero value enables fail-open by default. |
| v0.1.0 | Initial release. OpenAI + Anthropic + Google. |

The SDK is in early development. APIs may change between minor versions until 1.0.

---

## See also

- [Integration Modes](../integration-modes.md) — SDK mode vs proxy mode trade-offs
- [Quickstart](../getting-started/quickstart.md) — end-to-end first request walkthrough
- [Migrate from OpenAI direct](../migration/from-openai-direct.md)
- [Python SDK](python.md) · [Node.js SDK](nodejs.md)
