# Metering Accuracy

How TOLVYN measures cost — where it's exact, where it's approximate, and which direction the error goes. Only the answer to a model call is metered; every other call is recorded at $0 (see [Calls that are not model calls](#calls-that-are-not-model-calls)). Where TOLVYN cannot read the provider's own count, the request says so, and this page lists each case.

## Precision

- Costs are tracked in **microdollars** (1 USD = 1,000,000 µ$) using integer/decimal math — no floating-point drift.
- Per request, each token bucket (input, output, cached read, cache write) is priced at the model's published per-million-token rate and summed.
- A request whose input is above a model's long-context boundary is priced at that model's long-context rates.
- Prompt-cache writes are priced at the provider's write rate: Anthropic's 5-minute and 1-hour writes, and, on GPT-5.6 and later, OpenAI's 30-minute and 12-hour writes. Where an OpenAI model has no write rate, the tokens written are priced as input.
- Tokens Gemini counts for tool use are priced as input.

## Service tiers

A request is recorded at the rate of the tier the provider says served it: OpenAI Fast (also called priority), Flex and Ultrafast, Anthropic fast mode, and Gemini Priority and Flex. A tier TOLVYN has no rate for is recorded at the standard rate and tagged `tier_unpriced`, with the tier's name. Anthropic's Priority Tier, which is sold by commitment, is recorded that way.

| Tag | What it says |
|---|---|
| `requested_mode` | the tier the request asked for |
| `served_mode` | the tier the provider says served it |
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

Every answer is passed to you whole and unchanged, whatever its size. For metering, TOLVYN keeps the first and the last megabyte of an answer; an answer of 2 MB or less is metered whole. For a larger answer, the counts come from the provider's usage report in those parts, which is where OpenAI, Anthropic, Google and DeepSeek put it, and the request is tagged `answer_over_limit` with the answer's size in bytes. When the usage report is not in those parts, the request is still recorded: its counts are estimated from the request and from the answer's size, marked estimated, and tagged the same way. An estimate can be above or below what the provider counts.

## Where it currently under-counts

- **Batch usage.** The tokens a batch job uses, which the provider bills at its batch price, are not recorded. Each submission (OpenAI, Anthropic, Gemini) is recorded at $0 and tagged `batch_unmetered`, and the usage export's `notes` say so. Its `provider_response_id` is the batch's own id, so it can be matched to the batch in your provider's console. An OpenAI fine-tuning job or eval run is a submission of the same kind: its cost arrives after the call returns, so it is recorded and refused the same way.
- **Background responses.** An OpenAI response created with `background: true`, or any call sent with `background: true` through a custom connection, is recorded when it is created, from an estimate, because its answer then carries no usage; it is tagged `background_unmetered`. One that is streamed, and read to its end, is metered from the stream instead. Fetching it later records no usage: the fetch is a $0 call (below). Its cost is under-counted.
- **Transcriptions through a custom connection.** TOLVYN does not read an upload's form there, so a recording sent through your own gateway is recorded as `unknown` unless the gateway's answer names the model. It has no cost, and is tagged `unpriced`, unless the connection's priced-as catalogue holds that model. A model OpenAI bills by the minute (`whisper-1`, `gpt-transcribe`) has no cost there either way: TOLVYN does not read the recording's length. The tokens of such a request are charged to your budgets at the highest rate the provider can bill.
- **OpenAI speech.** A text-to-speech answer is a sound file that reports no usage, so the request is recorded with no cost, tagged `unpriced`, and charged to your budgets at $0.00003 for each character of its text and instructions, the dearest of OpenAI's published speech rates.
- **Gemini context cache storage.** Creating a context cache is metered: the tokens it caches are priced once, at the model's standard input rate, as Google bills them. Changing a cache's lifetime (its TTL or expiry time) is a free call: Google bills no tokens for it, so the usage its answer repeats is not recorded again. The storage Google bills per hour while the cache lives is not recorded; each creation is tagged `cache_storage_unmetered`, and the usage export's `notes` say so.
- **Claude's compaction and advisor steps.** When Claude shortens a long conversation, or consults another model as an advisor, Anthropic bills that step's tokens and states them apart from the request's own counts. They are not in the recorded cost. Such a request is noted `usage_total_mismatch`, and your budgets are charged for the difference.

**A budget cannot cap a batch submission or a background response.** Their cost arrives after the call returns. So while a hard or approval budget applies to a request, TOLVYN refuses a batch submission (a fine-tuning job and an eval run included) and a background response before they reach the provider, with HTTP 400, the error `async_usage_not_capped` and `x-should-retry: false`. Send the requests as ordinary calls, or run them where only a soft budget applies. Under a soft budget, or none, they pass, tagged as above, and their cost is under-counted.

A model TOLVYN cannot price is recorded with its cost left empty and charged to your budgets at the highest rate the provider can bill, so your budgets still count it while the price is missing.

## Calls that are not model calls

Only the answer to a model call is metered: a chat completion, a completion, a response, a message, an embedding, a Gemini `generateContent` call, an image, speech or video generation, an audio transcription or translation, and the creation of a Gemini context cache. Every other call that passes through TOLVYN is recorded at **$0**, with usage source `free`, no tokens, and the tags `unpriced: free_endpoint` and `call_kind`. That includes listing models, counting tokens, OpenAI moderations, uploading a file to OpenAI or Anthropic, listing or reading files, checking or cancelling a batch job and downloading its results, fetching or deleting a stored response or chat completion, and reading a Gemini context cache, changing its lifetime or deleting it. Such a call is not charged to any budget and raises no alert. It still counts as one request toward your plan's included requests, and a hard budget that has reached its amount refuses it, as it refuses every call.

Fetching a stored response or chat completion does not record its usage again: the call that created it was recorded.

A call TOLVYN does not recognise is checked against your budgets before it reaches the provider, as any call is. If its answer reports the provider's token usage, comes as a stream, or is larger than the part TOLVYN keeps, it is metered as a model call; if not, it is recorded at $0 as above, tagged `call_kind: unlisted`. Only a `GET`, `HEAD` or `DELETE` is recorded at $0 for its method alone: a request with any other method, or with a method-override header, is treated as a `POST`. Through a custom connection, every call but a `GET`, `HEAD` or `DELETE` is metered as a model call.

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
- **Images or video in a `gemini-embedding-2` request are flagged, not guessed.** Their tokens have no published per-token rate, so the request's cost covers its text and is marked **partly priced** (the tag `partly_priced: embedding_media`), and the media is charged to your budgets at the highest rate any Google model can bill, so a budget is never under-protected by it.
- **Inline audio is estimated by its duration before the call.** A budget reserves money before the request is sent. For audio sent inline, TOLVYN reads the clip's length and counts 25 tokens a second, as Google does, rather than counting the encoded bytes. This estimate only sizes the reservation: the recorded cost always comes from Google's own counts. An audio file passed by reference (`file_data`) has no length TOLVYN can read before the call, so its reservation is smaller; its recorded cost is still exact.
- **What each request records.** `modality` is what Google reported the request carried: `text`, or the non-text modalities joined by `+` in the order audio, image, video, document (for example `audio` or `audio+image`); it is part of the [ledger record](ledger.md). Alongside the input, cached and output token counts, each request also keeps their audio share, in `tokens_audio_input`, `tokens_audio_cached` and `tokens_audio_output`; each is a part of its total, never more.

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

**Gemini "thinking" tokens** are billed as **output** tokens. A Gemini 2.5+ request can return few or no visible text tokens while spending its budget on internal reasoning; those reasoning tokens are counted as output (which is how the provider bills them).

## See also

- [Spend Quotas → Burn-rate forecast](spend-quotas.md#burn-rate-forecast) — forecasts are estimates built on this metering
- [Reconciliation](reconciliation.md)
- [Tamper-Evident Ledger](ledger.md)
