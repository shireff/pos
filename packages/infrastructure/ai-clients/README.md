# @packages/infrastructure-ai-clients

The single entry point every AI feature uses. It is provider-agnostic, and it
runs with **no API key, no account and no network** by default.

## The free path (default)

With nothing configured, `new AIGateway()` builds the local provider:

| Runtime                        | Provider                                    | Generation        |
| ------------------------------ | ------------------------------------------- | ----------------- |
| Node (backend, tests, CI)      | `LocalDeterministicProvider`                | extractive only   |
| Tauri desktop / Capacitor app  | `LocalModelProvider` (on-device llama.cpp)  | yes, on device    |
| Anywhere, with `AI_LOCAL_SERVER_URL` | `OpenAICompatibleProvider` → your server | yes, your machine |

`LocalDeterministicProvider` is pure TypeScript: no model file, no socket. It
quotes facts that are already in the request, produces lexical embeddings and
scores categories. It reports `degraded: true` on every completion and says
plainly when a request needs a generative model instead of inventing an answer.
An image request raises `AICapabilityUnavailableError` rather than returning an
empty extraction.

To get real generation locally and for free, run a model server yourself and
point the gateway at it:

```bash
# llama.cpp, Ollama, vLLM and LM Studio all serve the OpenAI routes
AI_LOCAL_SERVER_URL=http://127.0.0.1:8080
AI_MODEL=qwen2.5-7b-instruct
```

`AI_LOCAL_SERVER_URL` must be localhost, a loopback address or a private
network host. A public endpoint there is rejected: the local slot is for models
you run, not for a paid API.

## Optional hosted providers

Hosted providers are an override a developer switches on. They are never
required, and the default stays local.

| Variable               | Meaning                                                        |
| ---------------------- | -------------------------------------------------------------- |
| `AI_GATEWAY_PROVIDER`  | `local` (default) · `groq` · `gemini` · `openai_compatible`     |
| `AI_API_KEY`           | Key for the hosted provider                                    |
| `AI_MODEL`             | Model name for the hosted provider                             |
| `AI_BASE_URL`          | Endpoint; defaults to the preset for `groq` and `gemini`        |
| `AI_LOCAL_SERVER_URL`  | Self-hosted OpenAI-compatible server for the local provider     |
| `AI_TIMEOUT_MS`        | Per-request timeout, default 20000                             |

`loadAIProviderConfig` validates all of this once, when the gateway is built:

- an unknown provider name is rejected with the allowed values,
- a hosted provider without `AI_API_KEY` is rejected,
- a hosted provider without `AI_MODEL` is rejected (no shipped model name can
  go stale),
- a self-hosted endpoint on the local network needs no key.

A misconfiguration therefore throws `AIConfigurationError` at startup instead of
failing in the middle of a sale. No model name or key is bundled with the
product.

## Honest degradation

```ts
const status = await gateway.getStatus();
// { provider: 'local', model: 'local-deterministic-v1', available: true,
//   requiresApiKey: false, capabilities: { generative: false, ... }, degraded: true }
```

Features should read `capabilities` before promising an answer: a provider
without `generative` cannot write a narrative, and one without `vision` cannot
read an invoice image. `AICapabilityUnavailableError` carries the missing
capability; `AIProviderUnavailableError` means a configured provider failed to
answer.

## What cannot be free

Card processing costs a fee by its nature: a payment provider takes a cut of
every card transaction, and no self-hosted option changes that. The payment
adapters in this product record tenders (cash, wallets, bank transfer, manual
card) without calling a gateway, so nothing here requires a paid account to
run. Hosted AI is a cost only if someone chooses it; the default is local.
