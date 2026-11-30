# Air Saathi — Voice-First Local Commerce

> **Speak to nearby local shops in your own language, confirm your order by voice, and hand off to a UPI app—without navigating a shopping app.**

Air Saathi is a voice-first, accessible mobile web PWA built for local Indian commerce (kiranas, cafes, and parlours). It lets customers discover nearby shops, ask live prices, place code-mixed voice orders, and pay via **UPI Blink** (direct Google Pay / PhonePe / Paytm deep links + QR) or simulated INR with spending limits.

---

## The Problem

1. **App-first commerce excludes millions:** Elderly users, people with low vision or limited hand mobility, and travellers in unfamiliar cities struggle with tiny text, multi-screen menus, and English-only typing.
2. **Real Indian speech is code-mixed:** Customers naturally say *"Mujhe two milk packets aur one bread chahiye"* or *"Don doodh ani ek pav pahije"*—standard single-language voice bots fail on mixed vocabulary and local quantities.
3. **Shopkeepers need zero-friction tools:** Small kirana and cafe owners don't have time to learn complex inventory software; they need to toggle stock, update prices (even by voice), and see live orders immediately.
4. **Voice payments must be honest and safe:** A voice assistant must never hallucinate prices, place orders from background noise, or claim *"Payment successful"* before the payment state actually succeeds.

---

## Our Solution

- **Voice-First Customer App (`/`):** Large, high-contrast UI (`20px+` body, `32px+` totals), a pulsing microphone button, spoken + live-text replies (`aria-live="polite"`), editable `+`/`-` cart summary, and a *"Type instead"* fallback.
- **6 Indian Languages + Code-Mixing:** Supports **Hindi, Marathi, Tamil, Bengali, Telugu, and English** with multi-language quantity parsing (`ek`, `do`, `don`, `rendu`, `teen`, `two`), product synonyms (`doodh` → Milk, `pav` → Bread), and fuzzy matching.
- **Tool-Constrained AI Agent:** Claude Haiku 5.5 (`claude-haiku-5-5`) is strictly constrained to 7 catalog/order/payment tools (`find_shops`, `get_catalog`, `check_stock`, `add_item`, `set_quantity`, `confirm_order`, `request_payment`)—with an automatic rule-based fallback if no API key is configured.
- **Merchant Dashboard (`/merchant`):** Short-lived, signed, one-shop server sessions; live incoming order queue (`new → ready → collected`), one-tap In/Out of Stock toggles, product CRUD, **UPI ID editor**, and voice price updates (*"Milk ka daam 32 rupaye kar do"*). The demo PIN is available only in development unless configured explicitly.
- **UPI Blink & Safe Payments (`/pay/[paymentId]` & `/history`):** Direct `upi://pay`, `tez://upi/pay` (Google Pay), `phonepe://pay`, and `paytmmp://pay` deep links + scannable QR code. UPI handoff is not server-verified settlement; production payment APIs fail closed until a provider and verified webhook are integrated. Simulated INR payment is development/test only.

---

## React Native / Expo App

The separate Expo app is in [`Air-Saathi-RN/`](./Air-Saathi-RN/). It adds a mobile-friendly Explore and Map experience, phone-motion gestures, and an iOS AirPods head-motion integration.

```powershell
cd Air-Saathi-RN
npm install
npm run test:motion
npx expo start
```

The motion replay suite tests deterministic synthetic samples; it is not physical-device validation. AirPods motion requires a compatible iPhone/AirPods development build and Xcode on macOS. Phone gyroscope/accelerometer behavior still needs physical iOS and Android validation. See the [motion engineering report](./Air-Saathi-RN/docs/motion-engineering.md).

---

## System Architecture & Voice Turn Flow

Every voice turn flows through a resilient provider fallback chain so the app never goes silent even without external API keys:

```mermaid
flowchart LR
    U["Customer Mic<br/>(getUserMedia + Noise Suppression)"] --> STT["/api/stt"]
    subgraph STT_Chain["Speech-to-Text Fallback Chain"]
        STT --> S1["1. Sarvam Saaras v4 (codemix)"]
        S1 -.fallback.-> S2["2. OpenAI gpt-transcribe"]
        S2 -.fallback.-> S3["3. Self-hosted faster-whisper"]
        S3 -.fallback.-> S4["4. Browser Web Speech API"]
    end

    STT_Chain -->|"Transcript + Confidence (< 0.6 asks to repeat)"| AG["/api/agent"]

    subgraph Agent_Brain["Agent & 7 Tools"]
        AG --> C1["Claude Haiku 5.5 (7 Tools)"]
        C1 -.fallback.-> C2["Code-Mixed Rule Parser"]
        C1 --> DB[("Supabase PostGIS / Local JSON")]
        C2 --> DB
    end

    Agent_Brain --> TTS["/api/tts"]
    subgraph TTS_Chain["Text-to-Speech Fallback Chain"]
        TTS --> T1["1. Sarvam Bulbul v3"]
        T1 -.fallback.-> T2["2. Browser speechSynthesis"]
    end

    TTS_Chain --> UI["Spoken Audio + High-Contrast Text UI"]
```

---

## Order, Spending Limit & UPI Blink Handshake

No payment is created without an explicit order read-back and spoken/tapped confirmation:

```mermaid
sequenceDiagram
    actor User as Customer
    participant App as Air Saathi UI
    participant Agent as /api/agent & /api/payments
    participant UPI as GPay / PhonePe / Paytm
    participant Shop as /merchant Dashboard

    User->>App: "Mujhe two milk packets aur one bread chahiye"
    App->>Agent: Parse items & fetch live catalog prices
    Agent-->>App: Stage = CONFIRM ("Total is ₹100. Proceed?")
    App-->>User: Speaks & displays order read-back

    alt Development-only simulated pay (not production settlement)
        User->>App: "Yes, pay"
        App->>Agent: initiateSimulatedPayment (idempotencyKey)
        Agent->>Agent: created -> pending -> success
        Agent-->>Shop: Order appears live (status: new)
        Agent-->>App: status = success + Receipt
        App-->>User: Speaks "Payment successful"
    else Development-only approval flow (over a demo spending limit)
        User->>App: "Yes, pay"
        Agent->>Agent: created -> pending (HMAC approvalToken)
        Agent-->>App: requiresApproval = true
        App-->>User: "Please approve the payment on your phone"
        User->>App: Taps Approve (verifies HMAC token)
        App->>Agent: resolvePaymentApproval -> success
        Agent-->>Shop: Order appears live (status: new)
    else UPI app handoff (settlement is not verified)
        User->>App: Taps "Pay via UPI Blink"
        App->>Agent: mode = upi_blink -> status = pending
        Agent-->>App: Shop upiId + deep links + QR + /pay/[id]
        User->>UPI: Taps GPay / PhonePe / Paytm or scans QR
        UPI-->>User: Completes UPI transfer manually
        User->>App: Returns from UPI (may enter a UTR)
        App->>Agent: No verified settlement proof
        Agent-->>App: Remains pending; production payment is unavailable
    end
```

---

## Development-Only Seed Data

The following Pune entries and catalogs are fixtures for local development and acceptance tests. They are marked as demo/unverified, are not returned by the public nearby-shop API, and must not be used as real business locations:

| Shop / Agent | Category | Coordinates (`lat, lng`) | Catalog Size | Demo UPI ID (editable in `/merchant`) |
| --- | --- | --- | --- | --- |
| **Sai Kirana** | Grocery | `18.5210, 73.8570` | 12 items | `saikirana@okaxis` |
| **Fresh Mart** | Grocery | `18.5235, 73.8595` | 12 items | `freshmart@okicici` |
| **Gupta General Store** | Grocery | `18.5280, 73.8640` | 12 items | `guptageneral@ybl` |
| **Tanishka Cakes & Cafe** | Cafe | `18.4525299, 73.8793442` | 42 items | `tanishkacafe@okhdfcbank` |
| **Amul Ice Cream Parlour** | Ice Cream | `18.4530148, 73.879137` | 16 items | `amulparlour@paytm` |

---

## Quick Start with Docker Compose

From the repository root, start the local development demo:

```bash
docker compose up --build
```

Then open:
- **Customer Voice App:** `http://localhost:3000`
- **Merchant Dashboard:** `http://localhost:3000/merchant` (development demo PIN: `1234`)
- **Receipts & Order History:** `http://localhost:3000/history`
- **Health Check:** `http://localhost:3000/api/health`

The local demo works with **zero API keys** (using Browser Web Speech API / `speechSynthesis`, the built-in code-mixed intent parser, and local JSON persistence in `/app/data/db.json`). This is not a production deployment configuration.

### Local Development & Tests (without Docker)

```bash
cp .env.example .env   # optional: add API keys
pnpm install
pnpm test              # runs the Vitest regression suite
pnpm dev               # starts Next.js dev server on http://localhost:3000
```

---

## Environment Variables & API Keys

All variables are optional for local demo mode (fallbacks activate automatically). **Never commit `.env`.**

| Variable | Purpose | Required for Production |
| --- | --- | --- |
| `SARVAM_API_KEY` | Sarvam **Saaras v4** (`codemix` STT) and **Bulbul v3** (TTS) | Recommended |
| `STT_PROVIDER` | `sarvam` \| `openai` \| `browser` (default: `sarvam`) | No |
| `TTS_PROVIDER` | `sarvam` \| `browser` (default: `sarvam`) | No |
| `STT_CONFIDENCE_THRESHOLD` | Minimum STT confidence before asking to repeat (default: `0.6`) | No |
| `SILENCE_PROMPT_SECONDS` | First silence check-in wait (default: `8`) | No |
| `SILENCE_IDLE_SECONDS` | Auto-stop listening timeout (default: `30`) | No |
| `OPENAI_API_KEY` | Optional STT fallback using `gpt-transcribe` (not `whisper-1`) | No |
| `WHISPER_SERVICE_URL` | Optional self-hosted `faster-whisper` `/transcribe` URL | No |
| `ANTHROPIC_API_KEY` | Claude Haiku 5.5 agent brain with 7 catalog/order/payment tools | Recommended |
| `AGENT_MODEL` | Anthropic model ID (default: `claude-haiku-5-5`) | No |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL (required for shared approved-shop/product storage) | **Yes** |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key | No |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase key for Postgres/PostGIS queries | **Yes** |
| `DATABASE_URL` | Postgres connection string | No |
| `SHOP_SEARCH_RADIUS_METERS` / `SHOP_SEARCH_MAX_RESULTS` | Bounded verified-shop discovery radius and count | No |
| `SHOP_CORS_ORIGINS` | Comma-separated exact browser origins allowed to call shop discovery | Required for cross-origin clients |
| `PAYMENT_MODE` | Development/test only: `simulated`; `razorpay_test` is not implemented | No |
| `PAYMENT_SIM_SECRET` | HMAC-SHA256 secret for development approval tokens; production payments remain disabled | No |
| `DEFAULT_SPEND_LIMIT_INR` | Per-order spending limit before phone approval (default: `500`) | No |
| `DEMO_LAT` / `DEMO_LNG` | Development/test fallback only; public production discovery requires valid coordinates | No |
| `MERCHANT_PIN_HASH` | SHA-256 hash of the Merchant Dashboard PIN (`MERCHANT_DEMO_PIN_HASH` is accepted only in development for compatibility) | **Yes** |
| `MERCHANT_SESSION_SECRET` | Random secret of at least 32 bytes for signing merchant sessions | **Yes** |
| `MERCHANT_SHOP_ID` | One approved shop bound to the configured production merchant PIN | **Yes** |

Production deployment must set `MERCHANT_PIN_HASH`, `MERCHANT_SESSION_SECRET`, and `MERCHANT_SHOP_ID`. Generate the PIN hash as the lowercase SHA-256 hex digest of the intended PIN, set the session secret to at least 32 cryptographically random bytes, and bind the credential to one approved shop ID. Production does not fall back to the development PIN, legacy demo PIN hash, or signing secret. Merchant sessions expire after four hours, use an HttpOnly/SameSite=Strict cookie, and mutating requests require a same-origin `Origin` header.

The current app has no per-owner identity or shop-to-user provisioning source. The configured PIN is therefore a shared credential, and selecting a shop at sign-in binds that session to exactly that shop; this is not multi-merchant account provisioning or proof that the PIN holder owns that shop. Add a real identity/ownership source before presenting the dashboard as independently provisioned merchant accounts.

---

## What Is Simulated vs. Real

- **Development-only simulation:** Automatic in-app INR settlement (`PAYMENT_MODE=simulated`) and local JSON fixtures. Production payment endpoints fail closed because no server-verified payment-provider integration or webhook is implemented.
- **Real handoff, not verified settlement:** **UPI Blink** deep links (`upi://pay`, `tez://`, `phonepe://`, `paytmmp://`) and QR codes can open UPI apps, but a client-entered UTR or confirmation is not proof of settlement and cannot mark an order paid in production.
- **Backend:** Apply `supabase/schema.sql` and configure the server-side Supabase URL/service-role key for approved shop discovery and product/shop storage. Orders, sessions, and payments still have local-JSON paths; they are not yet a production shared source of truth.
