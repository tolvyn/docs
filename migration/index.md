# Migrate to TOLVYN

TOLVYN sits in front of any AI proxy or direct OpenAI integration: the request and response shapes are the provider's, so your call sites stay as they are ([the few things TOLVYN changes in a call](../reference/api.md#what-tolvyn-changes-in-a-call)). What changes is the base URL, the key you send, and one piece of setup — registering your provider key with TOLVYN.
Pick your migration path:

| From | Time | Difficulty |
|------|------|------------|
| [Helicone](./from-helicone.md) | 15 minutes | Easy |
| [Portkey](./from-portkey.md) | 15 minutes | Easy |
| [OpenAI direct](./from-openai-direct.md) | 5 minutes | Trivial |

All migrations preserve your existing API calls. No prompt changes. No model changes.
TOLVYN is fail-open: if the proxy is unreachable and you configured a provider key, the SDK retries directly against the provider. Fail-open covers only the cases where TOLVYN was not reached — a connection failure (refused, DNS, TLS, connect timeout) or TOLVYN's own `503` with `X-Tolvyn-Unavailable: 1` — not a provider's `503`, any other `5xx`, or a timeout after the request was sent, and a fallen-back request is not metered. Proxy mode has no automatic fallback.
