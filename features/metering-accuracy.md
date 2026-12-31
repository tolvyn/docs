# Metering Accuracy

How TOLVYN measures cost — where it's exact, where it's approximate, and which direction the error goes. Only the answer to a model call is metered; every other call is recorded at $0 (see [Calls that are not model calls](#calls-that-are-not-model-calls)). Where TOLVYN cannot read the provider's own count, the request says so, and this page lists each case.

## Precision

- Costs are tracked in **microdollars** (1 USD = 1,000,000 µ$) using integer/decimal math — no floating-point drift.
- Per request, each token bucket (input, output, cached read, cache write) is priced at the model's published per-million-token rate and summed.
- A request whose input is above a model's long-context boundary is priced at that model's long-context rates.
- Prompt-cache writes are priced at the provider's write rate: Anthropic's 5-minute and 1-hour writes, and, on GPT-5.6 and later, OpenAI's 30-minute and 12-hour writes. Where an OpenAI model has no write rate, the tokens written are priced as input. Google's, on Gemini 4 from 12 January 2027, are [below](#gemini-4-cache-writes).
- Where a model has no rate for cached input, the tokens read from the cache are priced as input, and the request is marked `unpriced_bucket`. A missing input or output rate is never read as $0: the request's cost is left empty, as for a model TOLVYN cannot price ([below](#where-it-currently-under-counts)).
- Tokens Gemini counts for tool use are priced as input.

## Service tiers

A request is recorded at the rate of the tier the provider says served it: OpenAI Fast (also called priority), Flex and Ultrafast, Anthropic fast mode, and Gemini Priority and Flex. A tier TOLVYN has no rate for is recorded at the standard rate and tagged `tier_unpriced`, with the tier's name. Anthropic's Priority Tier, which is sold by commitment, is recorded that way.

| Tag | What it says |
|---|---|
| `requested_mode` | the tier the request asked for |
| `served_mode` | the tier the provider says served it. When a [fallback model](#claudes-fallbacks-and-refusals) answered, the speed stated for that model, and empty when none is |
| `mode_not_honoured` | the provider served another tier than the one asked for |
| `tier_unpriced` | a tier TOLVYN has no rate for: the cost is the standard rate's |

Requests recorded before 11 December 2026 (UTC) keep the cost they were recorded with: until then, service tiers were recorded at the standard rate, OpenAI's cache writes at the input rate, and Gemini's tool-use tokens not at all.

## Where metering is exact

For standard requests on a priced model — streaming or non-streaming — token counts come directly from the provider's own usage report, so the recorded cost is exact to the microdollar.

## Checked against the provider's own count

Where a provider states a total for a request, TOLVYN compares it with the tokens it recorded. If they differ, the request's `notes` in the usage export say `usage_total_mismatch` and by how many tokens: above zero when the provider's total is the higher. The recorded cost does not change.

When the provider's total is higher, your budgets are also charged for the difference, at the most those tokens could cost, so that a cap does not act late. The amount is in the notes as `usage_gap_budget_microdollars`, and it is why a budget can show more spend than your usage pages. For OpenAI, Anthropic, Google and DeepSeek, TOLVYN's operators are alerted as well.

A usage field TOLVYN does not know is noted as `usage_unmapped`, with the field's name.

Streamed Claude calls are recorded from the counts Anthropic states at the end of the stream, which include what its web search read. DeepSeek calls in its Claude or Responses format are recorded from the counts those formats state.

## What the recorded cost leaves out

The tokens a provider's own tools use are recorded, at the model's rate. The fees a provider charges per search, per session or per page are not:

| Provider | Not in the recorded cost |
|---|---|
| OpenAI | Web search and file search, per call. Containers (Code Interpreter, hosted shell), per session. File storage |
| Anthropic | Web search, per search: the request's `notes` say how many it ran, as `tool_use_unpriced`. Code execution, per container-hour |
| Google | Grounding with Search or Maps, per request or query. Indexing for file search. A context cache's storage, per hour |
| DeepSeek | Its separate search, fetch, document and speech calls: recorded at $0 |
| A custom connection | Any fee its gateway charges besides tokens |

## A usage report TOLVYN does not use

A usage count a gateway reports below 0 or above 2,147,483,647 is not used: the call is estimated from the request and the answer, marked estimated and tagged `usage_out_of_range`. A model name in a gateway's answer that cannot be stored (longer than 100 characters, or containing a NUL character) is not used either: the request's model is recorded and the row is tagged `model_name_out_of_range`. Any other text from a request or an answer that cannot be stored — too long for its field, a NUL character, or invalid UTF-8, such as an attribution header or a `service_tier` — is left empty, and the row is tagged `text_out_of_range` with the names of those fields. In each of these cases the request is still recorded.

## Very large answers

Every answer is passed to you whole, whatever its size; the one thing left out is [a chunk of token counts you did not ask for](../reference/api.md#what-tolvyn-changes-in-a-call). For metering, TOLVYN keeps the first and the last megabyte of an answer; an answer of 2 MB or less is metered whole. For a larger answer, the counts come from the provider's usage report in those parts, which is where OpenAI, Anthropic, Google and DeepSeek put it, and the request is tagged `answer_over_limit` with the answer's size in bytes. When the usage report is not in those parts, the request is still recorded: its counts are estimated from the request and from the answer's size, marked estimated, and tagged the same way. An estimate can be above or below what the provider counts.

## A call that is cut before its answer

A call can stay open through TOLVYN for 21 minutes when it is streamed. When it is not, for 11 minutes, or 16 for OpenAI. For Google, both limits are one minute longer than the ones Google publishes for its own API. For the other providers, the limit on a streamed call is TOLVYN's own choice; it is not a limit of the provider.

When TOLVYN's limit ends a call before its answer begins, you get HTTP 504 with the code `time_limit_reached`. If it had been sent, it also carries the header `x-should-retry: false`, so that it is not sent, and billed, again by itself.

When TOLVYN restarts, it lets open calls finish for 20 seconds and then ends them. A call ended before its answer began gets HTTP 502 with the code `server_stopping`. If it had been sent, it also carries `x-should-retry: false`, and it is recorded in the same way.

If a call was sent and nothing of its answer came, because it reached that limit, the connection dropped or your application stopped waiting, TOLVYN cannot know what the provider billed. The request is recorded with no cost and the note `cut_after_send`, and it is counted in the line "may cost more at your provider". Check your provider's bill. A call that never reached the provider is not recorded.

The same holds for a streamed call that is cut while its model is still reasoning, whether or not you were shown any of that reasoning: the provider bills it as output.

A streamed call that is cut after its answer began is recorded at an estimate of what had come, marked as estimated. Reasoning you were not sent is not in it.

Google's JavaScript SDK, `@google/genai`, sends a call once unless you set `retryOptions`. If you set it, the SDK sends a call that TOLVYN ended at its limit again, up to 5 times in all, or as many as you set in `attempts`; it does not read `x-should-retry`. Each one is a call of its own: your provider may bill it, and your budgets are charged what it was held at.

### Correct the charge

When you know what your provider billed for a call that was cut, an owner or admin can enter it. Open the call on the **Requests** page and choose **Enter what your provider billed**. To find these calls, tick **Charged at the most, not corrected** above the list.

- The amount must be between the two that the page shows: the least and the most the call can have cost. If your provider had already counted the call's input, and TOLVYN has a price for all of it, the least is the cost of that input, and $0 is refused.
- A reason is required, up to 500 characters. Do not put personal data in it. It is kept until your account is deleted.
- It can be done once for each call, and it cannot be changed. TOLVYN does not check the amount.

Every budget the call was charged to gets the difference back, if it is still in the same period. A hard budget that was full accepts calls again as soon as they fit. A budget whose period has ended is not changed: its spend began again at $0. When every period has ended, you can still enter the amount. It then changes no budget, and only records what the call cost.

The amount is always shown as entered by a person, with who entered it, when and why. The request's cost stays unknown, so the amount is not in your totals, reports, spend quotas or ledger. Alerts already sent stay as they are, and a budget whose spend went down can alert again at a threshold it had passed.

Providers show usage by model and by time, not by call. Some show single hours or minutes: look at the time the call was open. If you cannot tell the call apart, leave the charge as it is. Some calls cannot be corrected: calls cut before this was introduced, and calls whose charge could not be recorded. Their page says so.

### Client timeouts

Set your client's timeout longer than your slowest call. TOLVYN's own limits are the ones above: 21 minutes for a streamed call, and for one that is not streamed 11 minutes, or 16 for OpenAI.

If your client gives up before the answer comes, the provider may still bill the call. TOLVYN cannot know how much, so every budget that covers the call is charged the most it can have cost. That is usually far more than the call would have cost, and it stays until the budget's period ends, or until an owner or admin [corrects the charge](#correct-the-charge). A few such calls can use up a hard budget, and further calls are then refused. If your client sends the call again, the new one is a call of its own.

Set a maximum number of output tokens on each call, a little above the longest answer you need. It keeps that amount small. Without one, the call counts as the longest answer its model can write. [Budgets](budgets.md#how-the-check-works-reservation-based-pre-pay) names the field for each provider.

These clients stop waiting on their own unless you set another timeout (versions of December 2026, where none is named):

| Client | Stops waiting |
|---|---|
| Python: `openai`, `anthropic`; TOLVYN's `OpenAI`, `Anthropic` and `DeepSeek` | after 10 minutes in which nothing arrives |
| Python: `google-genai` | never |
| Python: Google's older `google-generativeai`; TOLVYN's `Google` | after 10 minutes |
| Node.js: `openai` 4, `@anthropic-ai/sdk` 0.20; TOLVYN's `OpenAI`, `Anthropic` and `DeepSeek` from 1.0.16 | after 10 minutes, if the answer has not begun |
| Node.js: `@google/genai` | never |
| Node.js: TOLVYN's `Google` from 1.0.16 | after 5 minutes in which nothing arrives; a `timeout` you set replaces this limit |
| Node.js: Google's older `@google/generative-ai`; TOLVYN's four clients before 1.0.16 | after 5 minutes in which nothing arrives. This is the limit of Node.js's own `fetch`; a longer `timeout` does not change it. For TOLVYN's clients, update |
| Go: `openai-go` 1.12; TOLVYN's OpenAI, Anthropic and DeepSeek clients from v0.1.7 | never |
| Go: TOLVYN's clients before v0.1.7, with fail-open on | after 30 seconds, if the answer has not begun. Update |
| Go: `anthropic-sdk-go` 1.43; Google's older `generative-ai-go`; TOLVYN's Google client | after 10 minutes |
| Go: `google.golang.org/genai` | never |

After they stop, these clients send the call again on their own, up to twice: the OpenAI and Anthropic clients for Python and Node.js; TOLVYN's `OpenAI`, `Anthropic` and `DeepSeek` for Python, and for Node.js before 1.0.16; TOLVYN's OpenAI, Anthropic and DeepSeek clients for Go before v0.1.7. Each time, your provider may bill it, TOLVYN records it and your budgets are charged. To have a call sent only once, set `max_retries` (Python) or `maxRetries` (Node.js) to 0.

From 1.0.16, TOLVYN's Node.js clients send a call that timed out again only if you set `maxRetries` yourself. See [Timeouts and retries](../sdks/nodejs.md#timeouts-and-retries).

## A request that arrives too slowly

The whole body of a request must reach TOLVYN within 5 minutes. While TOLVYN is receiving many slow ones at once, the slowest is ended sooner. That request gets HTTP 400 with the code `request_body_too_slow` and `x-should-retry: false`. It was not sent to your provider, it is not recorded, and your budgets are not charged. Send a smaller body, or use a faster connection. The time your provider then takes to answer is not part of these 5 minutes.

## Where it currently under-counts

- **Batch usage.** The tokens a batch job uses, which the provider bills at its batch price, are not recorded. Each submission (OpenAI, Anthropic, Gemini) is recorded at $0 and tagged `batch_unmetered`, and the usage export's `notes` say so. Its `provider_response_id` is the batch's own id, so it can be matched to the batch in your provider's console. An OpenAI fine-tuning job or eval run is a submission of the same kind: its cost arrives after the call returns, so it is recorded and refused the same way.
- **Background responses.** An OpenAI response created with `background: true`, or any call sent with `background: true` through a custom connection, is recorded when it is created, from an estimate, because its answer then carries no usage; it is tagged `background_unmetered`. One that is streamed, and read to its end, is metered from the stream instead. Fetching it later records no usage: the fetch is a $0 call (below). Its cost is under-counted.
- **Calls that may start work TOLVYN does not see.** A call TOLVYN does not recognise, that the provider accepts and answers without reporting usage, is recorded at $0 and marked `spend_unseen`: starting an agent session or a live session is one. It may cost nothing, or be billed to you later or elsewhere. The **Overview** and **Requests** pages say how many of the requests they show may cost more at your provider than their totals: batch submissions, background responses and these.
- **Transcriptions through a custom connection.** While a hard or approval budget applies, such an upload is refused ([why](budgets.md#a-request-tolvyn-cannot-read)). TOLVYN does not read an upload's form there, so a recording sent through your own gateway is recorded as `unknown` unless the gateway's answer names the model. It has no cost, and is tagged `unpriced`, unless the connection's priced-as catalogue holds that model. A model OpenAI bills by the minute (`whisper-1`, `gpt-transcribe`) has no cost there either way: TOLVYN does not read the recording's length. The tokens of such a request are charged to your budgets at the highest rate the provider can bill.
- **OpenAI speech.** A text-to-speech answer is a sound file that reports no usage, so the request is recorded with no cost, tagged `unpriced`, and charged to your budgets at $0.00003 for each character of its text and instructions, the dearest of OpenAI's published speech rates.
- **Gemini context cache storage.** Creating a context cache is metered: the tokens it caches are priced once, at the model's standard input rate, as Google bills them. Changing a cache's lifetime (its TTL or expiry time) is a free call: Google bills no tokens for it, so the usage its answer repeats is not recorded again. The storage Google bills per hour while the cache lives is not recorded; each creation is tagged `cache_storage_unmetered`, and the usage export's `notes` say so.

**A budget cannot cap a batch submission or a background response.** Their cost arrives after the call returns. So while a hard or approval budget applies to a request, TOLVYN refuses a batch submission (a fine-tuning job and an eval run included) and a background response before they reach the provider, with HTTP 400, the error `async_usage_not_capped` and `x-should-retry: false`. Send the requests as ordinary calls, or run them where only a soft budget applies. Under a soft budget, or none, they pass, tagged as above, and their cost is under-counted.

A model TOLVYN cannot price is recorded with its cost left empty and charged to your budgets at the highest rate the provider can bill, so your budgets still count it while the price is missing.

## Claude's compaction and advisor steps

When Claude shortens a long conversation, or consults another model as an advisor, Anthropic bills that step's tokens and lists them apart from the request's own counts. TOLVYN records such a request at the sum of its steps: Claude's own at the price of the model that served the request, and an advisor's at the advisor's own model's price. The request's token counts hold the advisor's tokens too, and its `notes` say which they are, as `advisor`: that model, its tokens and their cost.

When TOLVYN has no price for one of the models, the request's cost is left empty. Your budgets are charged for all its tokens at the highest rate the provider can bill, and that charge stands. The Overview and Requests pages say how many such requests there are, and what your budgets were charged for them.

A request recorded before TOLVYN read these steps keeps the cost it was recorded with, which left them out. It is noted `usage_total_mismatch`, and your budgets were charged for the difference.

## Claude's fallbacks and refusals

When a Claude request sets `fallbacks` and a model declines it, Anthropic runs it again on another model in the same call, and bills each attempt at the price of the model that ran it. TOLVYN records such a request at the sum of its attempts, each at its own model's price. The request is recorded under the model that answered, its token counts hold every attempt's, and its `notes` list the attempts, as `fallback`: each model, whether it declined, its tokens and their cost.

The full cost of a call with a fallback appears under the model that answered, including any billed attempt by a model that declined. Request Detail, which opens when you click the request on the Requests page, lists each one.

Anthropic does not bill a refusal that came before any output in the categories `cyber`, `cryptanalysis` and `general_harms`, or with a `null` category. TOLVYN records it at **$0** and keeps its tokens, whether or not the request set `fallbacks`. The request is noted `refusal_not_billed`, or its attempt `not_billed`, with the category. Every other refusal is recorded at its full price: one after some output, one in any other category, and one whose answer does not state its category.

**Fast mode:** an attempt is priced at the speed the answer states for it. Anthropic states only one attempt's, so each of the others is priced at the speed your request asked for it, and noted `speed=fast_requested` when that is fast. When your request says it two ways, the dearer is used. When Anthropic ran it at standard speed because your fast mode limit was reached, the recorded cost is higher than Anthropic's. A model Anthropic gives no fast mode is priced at its standard rate.

When TOLVYN has no price for one of the attempts, or no fast rate for one in fast mode, the request's cost is left empty. Your budgets are charged for all its tokens at the highest rate the provider can bill, and that charge stands.

**What this does not cover yet:**

- When a stream is cut after another model took over, Anthropic's list of the attempts never arrives. The request is recorded under the model that opened the stream, and the second model's input is not in its cost.
- A hard budget holds one attempt before the call, at the model you asked for. The cost of the others is charged when the answer arrives, so such a call can pass the budget.
- A request recorded before TOLVYN read these attempts keeps the cost it was recorded with: every attempt at one model's price, and an unbilled refusal at its full price.

## Calls that are not model calls

Only the answer to a model call is metered: a chat completion, a completion, a response, a message, an embedding, a Gemini `generateContent` call, an image, speech or video generation, an audio transcription or translation, and the creation of a Gemini context cache. Every other call that passes through TOLVYN is recorded at **$0**, with usage source `free`, no tokens, and the tags `unpriced: free_endpoint` and `call_kind`. That includes listing models, counting tokens, OpenAI moderations, uploading a file to OpenAI or Anthropic, listing or reading files, checking or cancelling a batch job and downloading its results, cancelling a fine-tuning job, hanging up a live call, fetching or deleting a stored response or chat completion, creating or changing a stored conversation, and reading a Gemini context cache, changing its lifetime or deleting it. Such a call is not charged to any budget and raises no alert. It still counts as one request toward your plan's included requests, and a hard budget that has reached its amount refuses it, as it refuses every call but the six that [only stop spending](kill-switch.md#calls-that-still-pass).

Fetching a stored response or chat completion does not record its usage again: the call that created it was recorded.

A call TOLVYN does not recognise is checked against your budgets before it reaches the provider, as any call is. If its answer reports the provider's token usage, comes as a stream, or is larger than the part TOLVYN keeps, it is metered as a model call; if not, it is recorded at $0 as above, tagged `call_kind: unlisted` and, when the provider accepted it, `spend_unseen`. While a hard or approval budget applies, one that names no model, or that hands out a key or starts a session that spends directly with the provider, is [refused](budgets.md#a-request-tolvyn-cannot-read). Only a `GET`, `HEAD` or `DELETE` is recorded at $0 for its method alone: a request with any other method, or with a method-override header, is treated as a `POST`. Through a custom connection, every call but a `GET`, `HEAD` or `DELETE` is metered as a model call.

A request whose path holds an encoded `?`, `#` or `%` (`%3F`, `%23`, `%25`) is refused before it reaches the provider, with HTTP 400, the error `ambiguous_path` and `x-should-retry: false`: the provider would read a different path from the one TOLVYN meters. Send the path without them.

## OpenAI transcriptions and translations

Each upload to OpenAI is recorded under the model it names, at OpenAI's published price. One sent through a custom connection is not (see above).

- **By the minute** (`whisper-1`, `gpt-transcribe`): the seconds OpenAI's answer reports. When it reports none (a `text`, `srt` or `vtt` answer), the recording's own length, read from the file and rounded up to a second, and the request is marked estimated. The request's `audio_seconds` says the length it was priced by.
- **By the token** (`gpt-4o-transcribe`, `gpt-4o-mini-transcribe`, `gpt-4o-transcribe-diarize`): the tokens OpenAI's answer reports, the recording's at the model's audio rate and the text's at its text rate. When the answer reports no tokens, OpenAI's own estimate of the price per minute, for the recording's length.
- **A hard or approval budget** holds the most OpenAI can bill for a recording of that length before the upload is sent.
- **The recording is never stored.**
- **Uploads to OpenAI recorded under their model with no cost, before TOLVYN held these prices** (December 2026), have been priced since: your budgets were given back all but that price, and the Budgets and Overview pages count it. The requests themselves still read `unpriced`.

## Gemini audio, speech and embeddings

- **Audio is priced at Google's audio rates.** Google's `usageMetadata` reports how many of a request's input, cached and output tokens were audio, per modality. TOLVYN prices that audio share at the model's audio rate and the rest at its text rate, so a request that sends a voice clip is charged what Google charges for audio, not the text rate.
- **Transcription and text-to-speech models** (for example `gemini-3.5-transcribe` and `gemini-3.8-flash-lite-tts`) are priced the same way: their input and output are audio on one side, at the rates Google lists for them.
- **A model with a single listed rate uses it for every modality.** Where Google lists no separate audio rate for a model, its audio tokens are priced at its text rate.
- **Embeddings are priced on input only.** An embedding produces no output tokens, so none are estimated. Google reports no usage for embedding calls, so the input is counted from the text you send (never from the JSON around it or from encoded media).
- **Images or video in a `gemini-embedding-2` request are flagged, not guessed.** TOLVYN does not price their tokens yet, so the request's cost covers its text and is marked **partly priced** (the tag `partly_priced: embedding_media`). The media is charged to your budgets at the highest input rate TOLVYN holds for a Google model. For images that is more than Google charges; for video it is less, so a budget can be under-charged by a request that embeds video.
- **Inline audio is estimated by its duration before the call.** A budget reserves money before the request is sent. For audio sent inline, TOLVYN reads the clip's length and counts 25 tokens a second, as Google does, rather than counting the encoded bytes. This estimate only sizes the reservation: the recorded cost always comes from Google's own counts. An audio file passed by reference (`file_data`) has no length TOLVYN can read before the call, so its reservation is smaller; its recorded cost is still exact.
- **What each request records.** `modality` is what Google reported the request carried: `text`, or the non-text modalities joined by `+` in the order audio, image, video, document (for example `audio` or `audio+image`); it is part of the [ledger record](ledger.md). Alongside the input, cached and output token counts, each request also keeps their audio share, in `tokens_audio_input`, `tokens_audio_cached` and `tokens_audio_output`; each is a part of its total, never more.

## Gemini 4 cache writes

From 12 January 2027 Google bills tokens written to its cache at 1.25 times your tier's input rate on every Gemini 4 model, and caching is on unless the request turns it off. Google's answers do not yet say how many tokens were written. Until they do, a prompt of 4,096 tokens or more is recorded at an assumed price: every input token that was not read from the cache is priced as written, and the request is marked `cache_write_assumed` with that number. It is counted as written, in `tokens_cache_write`, and Tokens In on the Requests page includes it.

- **Which way it can be wrong.** The assumption can be up to 25% above Google's charge for that input, for a part Google did not cache.
- **Recorded at the input rate:** a shorter prompt, a request that sends `"cache_control": {"mode": "off"}`, and the tokens Gemini counts for tool use.
- **A hard or approval budget** holds the write rate for every Gemini 4 prompt from that day, whatever its length and whether or not it turns the cache off.
- **When an answer gives the number,** in a field whose name says it counts tokens written to the cache, TOLVYN prices that number instead and marks the request `cache_write_reported`.

TOLVYN applies the price from 08:00 UTC on that day. Reads from the cache, batch jobs, and Gemini 3 and earlier do not change.

## Reconciliation is the backstop

Upload your provider invoices and TOLVYN reconciles its metered spend against them, surfacing any drift. See [Reconciliation](reconciliation.md).

## "Why does my call show $0.0000?"

The dashboard shows costs to four decimal places. A cheap model or a single small call can cost only a few microdollars — below $0.0001 — so it **rounds to `$0.0000` in the UI even though it was metered**. The stored value is exact (microdollar precision), and usage analytics sum the exact figures, not the rounded display. A call that is not a model call shows `$0.0000` because it is $0: its usage source is `free`.

## Served-model names

The dashboard shows the model the **provider actually served**, which may be a concrete snapshot behind an alias:

| You request | May appear as | Billed at |
|---|---|---|
| `deepseek-chat` | `deepseek-v4-flash` | the `deepseek-chat` rate |
| `claude-haiku-4-5` | `claude-haiku-4-5-20251001` | the `claude-haiku-4-5` rate |

This is expected and correctly priced — the cost uses the canonical family rate regardless of the served snapshot name.

**Names a provider serves with another model.** OpenAI serves `gpt-5.6` with `gpt-5.6-sol`. Since 1 December 2026 Google serves `gemini-2.5-flash` with `gemini-3.5-flash-lite`, and `gemini-2.5-pro` with `gemini-3.8-flash`. A request under one of these names is priced, and held against your budgets, as the model that serves it. When the request is recorded under the older name, its `notes` name the model it was priced as, as `priced_as`.

**Gemini "thinking" tokens** are billed as **output** tokens. A Gemini 2.5+ request can return few or no visible text tokens while spending its budget on internal reasoning; those reasoning tokens are counted as output (which is how the provider bills them).

## See also

- [Spend Quotas → Burn-rate forecast](spend-quotas.md#burn-rate-forecast) — forecasts are estimates built on this metering
- [Reconciliation](reconciliation.md)
- [Tamper-Evident Ledger](ledger.md)
