# Air Saathi: Round 2 Build Roadmap

Nov 28, 2026 · @PArth kk

## Vision and goals

Round 2 delivers one thing: a working voice-first shopping demo where a customer speaks to a nearby kirana's AI agent, orders, and pays with simulated money, end to end, without navigating a shopping app.

**What the prototype must prove**

- **The central experience:** discover a shop, ask about products, order, confirm and pay, collect. All by speaking.
- **Real Indian speech:** Hindi, Marathi, Tamil, Bengali, Telugu and English, including code-mixing such as "Mujhe two packets milk chahiye".
- **Safe money handling:** the app never says "payment successful" until the payment system returns success. Spending limits are enforced.
- **Shopkeeper simplicity:** a kirana owner can add products, change prices and mark stock without learning software.
- **Graceful failure:** noise, accents, silence and misheard input each have a defined recovery.

**Success targets (my proposed numbers, adjust as needed)**

- 9 of 10 scripted demo orders complete by voice alone.
- Spoken reply starts within about 2.5 seconds of the user finishing a sentence.
- Every order is read back before payment, with zero payments created without an explicit spoken "yes".
- Tier 1 languages (Hindi, English, Marathi) demo cleanly. Tier 2 (Tamil, Bengali, Telugu) work through the same pipeline with a visible fallback if recognition confidence is low.

## Users and scope

Two user groups, one demo city (Pune), three simulated kirana stores.

| Group | Who | Languages | What they need |
| --- | --- | --- | --- |
| Customers | Elderly people, people with low vision or limited hand mobility, travellers in unfamiliar cities | Hindi, Marathi, Tamil, Bengali, Telugu, English, often mixed in one sentence | Find a shop and buy by talking. Large text, minimal buttons, no typing |
| Shopkeepers | Small kirana owners | Their local language plus some English | Put catalog, prices and stock online in minutes, ideally by speaking |

**In scope for Round 2**

- Voice-first customer app (mobile web PWA) with the full discover, order, pay, collect flow.
- Three seeded kirana agents with geo-tags, catalogs and INR prices.
- Merchant dashboard: products, prices, availability, incoming orders.
- Simulated payments with a spending limit and a phone-approval step.
- Order history and receipts.
- Error recovery for noise, accents, mixed languages, silence, accidental activation.

**Out of scope (say so in the demo, don't pretend)**

- Real money, real UPI settlement, real merchant onboarding.
- Delivery logistics. The model is collect from shop.
- Native AirPods spatial audio. The prototype works with any earbuds as a normal audio device.

## Tech stack

The stack is a Next.js PWA with Sarvam for Indian-language speech, Claude Haiku 5.5 as the agent brain constrained by tools, and a simulated payment service we write ourselves.

&#91;embedded content: architecture · voice turn and data flow\]

A voice turn runs phone, speech to text, agent, text to speech, phone. The agent reaches shop data and payments only through tools, and the merchant dashboard shares the same database.

| Layer | Primary choice | Why | Fallback |
| --- | --- | --- | --- |
| App shell | Next.js (App Router), TypeScript, Tailwind, installable PWA | One codebase for customer app, merchant dashboard and API routes that keep keys server-side | Vite + React with an Express API |
| Audio capture | Browser `getUserMedia` with noiseSuppression, echoCancellation, autoGainControl; Silero VAD in the browser (`@ricky0123/vad-web`) | Detects end of speech and filters street noise before any API call | Push-to-talk button |
| Speech to text | Sarvam **Saaras v4**, `codemix` output mode, language hint or auto-detect | Built for Indian languages and accents; covers Hindi, Marathi, Tamil, Bengali, Telugu and English in one model | OpenAI `gpt-transcribe`, then the browser Web Speech API |
| Open-source Whisper | Optional self-hosted `faster-whisper` behind a small `/transcribe` service | Free and offline-capable if API credit runs out; slower and weaker on code-mixed speech | Skip unless needed |
| Agent brain | Claude Haiku 5.5 (`claude-haiku-5-5`) through the Anthropic API with tool calling | Fast and cheap; handles mixed-language phrasing and spoken corrections like "no, three" | Rule-based intent parser with synonym dictionary and fuzzy match |
| Agent tools | `find_shops`, `get_catalog`, `check_stock`, `add_item`, `set_quantity`, `confirm_order`, `request_payment` | The model can only quote prices and stock the tools return, so it cannot invent them | Same tools called by the rule parser |
| Text to speech | Sarvam **Bulbul v3** (11 languages, 30+ voices); Bulbul v4 Flash is the newer option | Natural Indian voices; handles Hindi-English mixed text directly | Browser `speechSynthesis` |
| Database | Supabase Postgres with PostGIS for distance queries | Geo-search for nearby shops, realtime order updates, free tier | SQLite with Prisma and a haversine function |
| Realtime | Supabase Realtime or server-sent events | Pushes new orders to the merchant dashboard and approval requests to the phone | Polling every 2 seconds |
| Payments | Own simulated payment service: `created → pending → success / failed`, idempotency keys, spending limits, phone approval | Safe, deterministic, no real money; enforces "never claim success early" in code | Razorpay test mode as a stretch goal |
| Hosting | Vercel for the app, Supabase for data | HTTPS is required for microphone access; one-click deploys | Local `localhost` demo |
| Testing | Vitest, Playwright, a folder of recorded test utterances | Repeatable checks for the voice flow and payment rules | Manual script |

**Notes that affect the build**

- **Whisper:** OpenAI's `whisper-1`, `gpt-4o-transcribe` and related models are deprecated and shut down on 26 February 2027, and OpenAI recommends `gpt-transcribe` for new work. Do not build the primary path on Whisper-1.
- **Sarvam limits:** the REST speech endpoint handles clips of up to 30 seconds. Our turns are a few seconds, so REST is enough for the prototype. Streaming can come later.
- **Model names change:** confirm current Sarvam, Anthropic and OpenAI model IDs on the day you start Phase 1.

## Features

Every feature below serves the central experience: speak to a nearby shop and finish a purchase without navigating an app. Priority: **M** = must have for the demo, **S** = should have, **C** = could have.

**Customer app (voice-first)**

| Feature | What it does | Priority |
| --- | --- | --- |
| Welcome and listening state | Speaks the welcome line, shows a pulsing mic taking about a quarter of the screen, lists nearby merchant agents by distance | M |
| Shop discovery | "Find a grocery shop nearby" returns the two closest matching shops. Pick by name, "the first one", "the second one" or Hindi ordinals | M |
| Merchant agent chat | Answers availability and price questions from the live catalog: "Do you have milk and bread?" | M |
| Ordering by voice | Adds items and quantities from natural speech, including mixed language: "Ek bread aur two milk packets" | M |
| Read-back and confirmation | Repeats the full order and total, then waits for a spoken yes. Accepts corrections: "No, three" | M |
| Editable order summary | Large item list with plus and minus buttons and a total | M |
| Payment with spending limit | Checks the limit, runs the simulated payment, shows success only after the payment service confirms | M |
| Phone approval screen | When the order is above the limit, speaks "Please approve the payment on your phone" and shows Approve and Decline | M |
| Receipt and history | Transaction ID, shop, items, total, time. Full history list | M |
| Language switch | Replies in the language the user spoke, with a matching voice | S |
| Type instead | Small fallback link, never required | S |
| Reorder | "Same as last time" repeats the previous order | C |

**Merchant agent**

- Each shop is one agent with a location, catalog, prices and stock.
- It answers only from its own catalog. If an item is missing or out of stock, it says so and offers an in-stock alternative.
- It confirms the order with the shop owner's dashboard in real time.

**Merchant dashboard**

| Feature | What it does | Priority |
| --- | --- | --- |
| Simple login | Shop PIN for the demo | M |
| Product list | Add, edit and delete products with name, price in INR, unit | M |
| Availability toggle | One tap marks an item in or out of stock | M |
| Incoming orders | New orders appear live with items and status: new, ready, collected | M |
| Voice catalog update | "Milk ka daam 32 rupaye kar do" updates a price after a spoken confirmation | S |
| Daily summary | Orders and revenue for the day | C |

**Error recovery (built into the voice loop)**

- Low speech confidence: "I couldn't hear you clearly. Could you repeat that?"
- Silence: after a short wait, "Are you still there? You can continue whenever you're ready."
- Unknown shop name: lists nearby shops and offers ordinal selection.
- Misheard item or quantity: "Did you mean two milk packets?" with spoken correction.
- Accidental activation: no order or payment is created without an explicit spoken request and a spoken yes.

## Requirements

The build must satisfy these in order of importance: payment honesty, voice-only completion, accessibility, then speed and polish.

**Functional**

1. A full order completes by voice alone: discover, ask, order, confirm, pay, collect.
2. Seed data: at least three kirana stores (Sai Kirana, Fresh Mart, Gupta General Store) with latitude and longitude, and about 12 products each priced in INR.
3. Nearby-shop search returns results sorted by distance from the user's location, with a fixed demo location as fallback if location permission is denied.
4. The agent only states prices and stock that the catalog returns.
5. Every order is read back and confirmed by a spoken yes before payment.
6. Payment state is `created → pending → success` or `failed`. The words "Payment successful" are spoken only after the payment service returns `success`.
7. Spending limit per order, default ₹500, editable in settings, with a demo toggle that lowers it so the approval screen can be shown.
8. Merchant changes to price or availability show up in the agent's next answer without a restart.
9. Receipts and history persist across page reloads.

**Language and speech**

- Tier 1 (demo-ready): Hindi, English, Marathi, including Hinglish and Marathi-English mixing.
- Tier 2 (same pipeline, tested on a smaller phrase set): Tamil, Bengali, Telugu.
- Numbers and quantities in speech ("do", "two", "don", "rendu") map to the same integer.
- Product synonyms (doodh, dudh, milk; pav, bread) map to the catalog item.
- Recognition confidence below a set threshold triggers the repeat prompt instead of acting.

**Accessibility**

- Body text at least 20 px and key facts (shop, items, total) at least 32 px, with high contrast.
- One primary action per screen. No typing required anywhere.
- Every spoken line is also shown as text, and every screen works with a screen reader.
- Works with earbuds or the phone speaker.

**Performance and reliability (targets)**

- Spoken reply starts within about 2.5 seconds of end of speech.
- If an API call fails, the app falls back to the next provider and says so plainly instead of going silent.
- Duplicate payment taps never create two payments, using idempotency keys.

**Privacy and safety**

- Audio is sent to the speech provider only while the mic is active, and is not stored by default.
- API keys live only on the server, never in the browser bundle.
- The demo is clearly labelled as simulated: no real money, no real merchants.

## Credentials and environment variables

Four accounts are needed to build the core demo (Sarvam, Anthropic, Supabase, Vercel). OpenAI, Razorpay and a self-hosted Whisper service are optional fallbacks.

| Service | Variable | Needed from | Where to get it | Required |
| --- | --- | --- | --- | --- |
| Sarvam AI (speech to text, text to speech) | `SARVAM_API_KEY` | Phase 1 | Sarvam developer dashboard. Sent as the `api-subscription-key` header. Check the pricing page for free trial credit | Yes |
| Anthropic (agent brain) | `ANTHROPIC_API_KEY` | Phase 3 | Claude Console, then create an API key and set a monthly spend cap | Yes |
| Supabase (database, realtime) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Phase 0 | Supabase project settings, API section | Yes |
| Supabase (server only) | `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` | Phase 0 | Same page. The service role key bypasses row security, so it must never reach the browser | Yes |
| Vercel (hosting) | none in the app. Optional `VERCEL_TOKEN` for CI | Phase 6 | Vercel account, import the GitHub repo, paste env vars in project settings | Yes for deploy |
| OpenAI (fallback speech to text) | `OPENAI_API_KEY` | Phase 1 (optional) | OpenAI platform. Use `gpt-transcribe`, not `whisper-1` | No |
| Self-hosted Whisper (offline fallback) | `WHISPER_SERVICE_URL` | Phase 1 (optional) | Run `faster-whisper` yourself. No key, only a URL | No |
| Razorpay test mode (payment stretch) | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Phase 4 (optional) | Razorpay dashboard, test mode keys | No |

**App configuration (not secrets, but keep them in `.env`)**

```bash
# --- Speech ---
SARVAM_API_KEY=
STT_PROVIDER=sarvam            # sarvam | openai | browser
TTS_PROVIDER=sarvam            # sarvam | browser
STT_CONFIDENCE_THRESHOLD=0.6
SILENCE_PROMPT_SECONDS=8
SILENCE_IDLE_SECONDS=30
OPENAI_API_KEY=                # optional fallback
WHISPER_SERVICE_URL=           # optional self-hosted fallback

# --- Agent ---
ANTHROPIC_API_KEY=
AGENT_MODEL=claude-haiku-5-5

# --- Data ---
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
DATABASE_URL=

# --- Payments (simulated) ---
PAYMENT_MODE=simulated         # simulated | razorpay_test
PAYMENT_SIM_SECRET=            # random string, signs approval tokens and receipts
DEFAULT_SPEND_LIMIT_INR=500
RAZORPAY_KEY_ID=               # optional
RAZORPAY_KEY_SECRET=           # optional

# --- Demo ---
APP_BASE_URL=http://localhost:3000
DEMO_LAT=18.5204               # Pune
DEMO_LNG=73.8567
MERCHANT_PIN_HASH=              # required in production; SHA-256 hex of merchant PIN
MERCHANT_SESSION_SECRET=        # required in production; random secret of at least 32 bytes
```

**Handling rules**

- Commit a `.env.example` with empty values. Never commit `.env`, and add it to `.gitignore` on day one.
- Only variables starting with `NEXT_PUBLIC_` reach the browser. Keep every other key server-side and call providers from API routes.
- Create a separate key per provider for this project, set a spend cap where the dashboard allows, and rotate all keys after the demo if the repo is public.
- Microphone access needs HTTPS. `localhost` works in development and Vercel gives HTTPS in production.
- If you meant the Wispr Flow dictation app by "whisper flows", it is a developer tool for dictating text and is not part of this product. If you meant Whisper speech recognition, the two options above cover it.

## Phase-wise roadmap

Seven phases take the build from an empty repo to a recorded end-to-end demo, about 13 effort days for one builder using AI-assisted coding. Each phase ends at a gate: do not start the next phase until the gate passes. Open question: what is the Round 2 deadline? Phases are sized in effort days, not calendar dates, so compress or stretch them once you know.

&#91;embedded content: roadmap · 7 phases, 7 gates\]

Read top to bottom: each diamond is the gate that must pass before the next phase starts, and Phase 3 is the longest.

### Phase 0: Foundations (about 0.5 day)

- Create the Next.js + TypeScript + Tailwind repo and PWA manifest.
- Create the Supabase project, enable PostGIS, add a `.env.example` and `.gitignore`.
- Define tables: `shops`, `products`, `orders`, `order_items`, `payments`, `sessions`.
- Seed three kiranas with coordinates and about 12 products each.
- **Gate 0:** the app runs locally, reads seeded shops from the database, and a hello-world page is live on Vercel.

### Phase 1: Voice loop (about 2 days)

- Mic capture with noise suppression, echo cancellation and Silero voice activity detection.
- Server route that sends audio to Sarvam Saaras v4 and returns text and confidence.
- Text to speech through Sarvam Bulbul v3, with browser `speechSynthesis` as fallback.
- Provider fallback chain: Sarvam, then `gpt-transcribe` or self-hosted Whisper, then browser speech recognition.
- Listening indicator, the welcome line, and an "I heard: …" echo for debugging.
- **Gate 1:** speak one sentence each in Hindi, Marathi and English and hear a correct spoken reply, with the reply starting in about 2.5 seconds.

### Phase 2: Shops and merchant dashboard (about 2 days)

- Nearby-shop query by distance, with a fixed Pune demo location as fallback.
- Shop selection by name or ordinal ("the first one", "pehli wali").
- Merchant dashboard: PIN login, product CRUD, in or out of stock toggle, live incoming orders.
- Realtime updates between dashboard and customer app.
- **Gate 2:** changing a price on the dashboard changes the price the shop quotes on the next question.

### Phase 3: Agent and ordering (about 3 days)

- Claude Haiku 5.5 agent with the seven tools from the tech stack and a system prompt that forbids stating anything the tools did not return.
- Synonym dictionary and fuzzy matching for products, quantities and code-mixed phrases.
- Order state machine: `IDLE → DISCOVER → SELECT_SHOP → ORDERING → CONFIRM → PAYMENT → DONE`.
- Read-back with spoken correction, editable order summary, out-of-stock alternatives.
- Rule-based fallback parser if the model call fails.
- **Gate 3:** 9 of 10 scripted code-mixed orders reach the correct read-back, and no order is created without an explicit spoken request.

### Phase 4: Payments and receipts (about 1.5 days)

- Simulated payment service with `created → pending → success / failed`, idempotency keys and a signed approval token.
- Spending-limit check, phone approval screen, and the exact over-limit line.
- Receipt screen, transaction history, merchant notification on payment success.
- Optional stretch: Razorpay test mode behind `PAYMENT_MODE`.
- **Gate 4:** "Payment successful" is spoken only after the service returns success. Over-limit orders wait for approval. Double taps create one payment.

### Phase 5: Hardening for the real world (about 2 days)

- Low-confidence repeat prompt, silence prompts at 8 and 30 seconds, accidental-activation guard.
- Record 30 to 50 test utterances: street noise, different accents, Hinglish and Marathi-English, plus a few Tamil, Bengali and Telugu phrases.
- Measure first-read-back accuracy per language and tune thresholds and keywords.
- Accessibility pass: text sizes, contrast, screen reader labels, one-action screens.
- **Gate 5:** every recovery case in the features list passes, and Tier 2 languages either work or fall back visibly.

### Phase 6: Polish, deploy and demo (about 1.5 days)

- Production deploy on Vercel with env vars, spend caps and a health check.
- Demo script with a reset button that restores seed data.
- README with setup steps, the architecture, and an honest list of what is simulated.
- Record a backup demo video in case the live network or speech API fails.
- **Gate 6:** two clean end-to-end runs in a row without intervention, plus the recorded video.

## Risks and fallbacks

The biggest risk is a misheard order leading to a wrong payment, so the design makes every order pass a read-back and a spoken yes before money moves.

| Risk | What goes wrong | Mitigation | Fallback if it still fails |
| --- | --- | --- | --- |
| Speech accuracy on accents, noise and code-mixing | Wrong item or quantity | Saaras v4 `codemix` mode, keyword hints for catalog names, fuzzy match, read-back before payment | Ask to repeat, then offer the type-instead link |
| Tamil, Bengali, Telugu quality | Recognition is weaker than Hindi and English in the demo | Treat as Tier 2, test with a recorded phrase set early in Phase 5 | Show confidence and ask for a repeat, never guess |
| Speech API outage or rate limit | The demo goes silent | Provider fallback chain and a spoken error message | Pre-recorded backup video |
| Latency | Replies feel slow, which is worst for elderly users | Short turns, Haiku-class model, stream text to speech, cache catalog | Show a "working on it" sound and text |
| Agent invents a price or item | Customer is quoted something the shop does not sell | Tool-only answers, validate every total in code, not in the model | Rule-based parser |
| Payment claimed too early | Customer thinks they paid when they did not | Payment state machine in code, success line triggered only by the service response, idempotency keys | Block the spoken success line on any non-success state |
| Accidental activation | Order or payment created from background talk | Two-step intent: explicit request, then a spoken yes at read-back | Cancel on silence |
| Cost overrun | API credit runs out mid-build | Spend caps, short audio clips, cache repeated phrases, small test set | Self-hosted Whisper and browser speech |
| Model deprecations | A model ID stops working | Model IDs in env vars, verified at the start of Phase 1 | Switch `STT_PROVIDER` or `AGENT_MODEL` |
| Secrets leak | Keys end up in the repo or browser | `.env` ignored, server-side calls only, rotate after demo | Revoke and reissue |

## Demo plan and acceptance tests

The demo passes when the happy path below runs by voice alone, then two recovery cases run live, with no manual taps except the phone approval.

| Step | You say | Air Saathi says or shows | Must be true |
| --- | --- | --- | --- |
| 1. Start | (open the app) | "Welcome to Air Saathi. You can ask me to find a shop or buy something nearby. What are you looking for?" Mic pulses, three shops listed by distance | Welcome is spoken and shown |
| 2. Discover | "Find a grocery shop nearby." | "I found two grocery shops nearby. One is Sai Kirana, and the other is Fresh Mart. Which one would you like?" | Sorted by distance |
| 3. Choose | "The first one." | Connects to the Sai Kirana agent | Ordinals and names both work |
| 4. Ask | "Do you have milk and bread?" | "Yes, we have milk for ₹30 and bread for ₹40." | Prices come from the catalog |
| 5. Order | "Mujhe two milk packets aur one bread chahiye." | "Your order is two milk packets and one bread. The total is ₹100. Would you like to proceed?" Item list and total on screen | Code-mixed quantities and items correct |
| 6. Pay | "Yes, pay." | Within the limit: payment runs, then "Payment successful. Your order has been confirmed." Receipt shown | Success line only after the service returns success |
| 7. Collect | "Thank you." | "Your order is confirmed. You can collect it from Sai Kirana." then "You're welcome!" | Order appears on the merchant dashboard |

**Recovery cases to run live**

1. **Over the limit:** lower the demo limit to ₹80, repeat the order. Expect "This order costs ₹100. Please approve the payment on your phone." Approve on the phone screen, then receipt.
2. **Noise or mishearing:** play street noise, mumble the order. Expect the repeat prompt or "Did you mean two milk packets?" and a spoken correction.
3. **Merchant change:** raise milk to ₹32 on the dashboard and ask again. The next quote reflects it.

**Acceptance checklist**

- [ ] Happy path completes by voice alone, twice in a row.
- [ ] Hindi, Marathi and English each complete the ordering step.
- [ ] Over-limit approval flow works and never claims success early.
- [ ] Double tap on pay creates one payment.
- [ ] Receipt and history survive a page reload.
- [ ] Silence prompt fires after the configured wait.
- [ ] No API key appears in the browser bundle or the repo.
- [ ] Backup demo video recorded.

**Sources**

- [Sarvam models overview](https://docs.sarvam.ai/api/getting-started/models): Saaras v4, Bulbul v3 and v4 Flash, language lists.
- [OpenAI file transcription guide](https://developers.openai.com/api/docs/guides/speech-to-text): `gpt-transcribe` recommendation and the 26 February 2027 shutdown of `whisper-1` (page read through its "Improving reliability" section).
- Claude model ID `claude-haiku-5-5` is from Anthropic's published model list. Confirm it in the Claude Console before Phase 3.
