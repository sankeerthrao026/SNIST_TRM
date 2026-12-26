# RuralCred + TriVeda

Evidence-gated financial decision engine and multilingual advisory platform for rural micro-entrepreneurs and kirana shops in Telangana.

**Team:** Sathvik, Meghana, Sankeerth

---

## Problem

Small rural shopkeepers and micro-entrepreneurs often rely on mixed cash, UPI, and informal credit (*khata*) records with imperfect receipts and handwritten notes. Generic chatbots can guess numbers, invent causes for cash shortages, or recommend spending that breaks upcoming supplier bills.

## What It Does

RuralCred provides the multilingual web application (Next.js + FastAPI + Firebase Auth/Firestore + ChromaDB RAG), and TriVeda embeds deterministic **integer-paise** decision guardrails inside FastAPI:

- **Single Ledger & Money Trail:** Records entries using existing Firestore `users/{uid}/logbook` with structured tags (`#tx:`, `#dir:`, `#pay:`, `#party:`, `#confirmed:`). Tracks 8 transaction types (`sale`, `expense`, `supplier_payment`, `supplier_advance`, `money_lent`, `loan_received`, `repayment`, `credit_sale`) and 3 cash directions (`in`, `out`, `none`). Lending, advances, loan receipts, and repayments are excluded from operating P&L; credit sales and UPI do not change expected drawer cash. Old untagged entries show **`Unknown`**.
- **Cash-Safety Decision Engine:** Reconciles independent counted drawer cash against expected cash without inventing causes for mismatches. Evaluates up to 3 binary uncertainties (max 8 dated paths) and returns an honest 4-state verdict: **`WARN`**, **`INFORM`**, **`ASK`** (one decision-changing question), or **`ABSTAIN`**. Answering *Unsure* keeps both branches open.
- **Voice & OCR Capture (Confirmation Required):**
  - Voice input routes **ElevenLabs (`scribe_v2`) → Sarvam AI (`saaras:v4`) → Browser Web Speech API** with editable transcripts; nothing auto-saves.
  - Receipt/ledger OCR sends images to **Google Gemini Vision** (with Tesseract offline fallback), converts Telugu/Devanagari digits and Indian commas, leaves unreadable fields blank, and disables Confirm while amount or direction is missing.
- **Business & Finance Advisors:** Grounded in the user's real logbook/Khata snapshot and TriVeda context signals. Credit/khata questions start with **`Yes` / `No` / `Not yet`**, separate cash loans from goods on credit, and explain when AI is unavailable. Advisors cannot override `WARN`, `ABSTAIN`, or blocked verdicts.
- **Market & Supply Modules (Synthetic Demo Data):**
  - **Market & Map:** OpenStreetMap/Leaflet map of 4 Telangana wholesale markets (Begum Bazar, Kukatpally Rythu Bazar, Bowenpally, Gaddiannaram) + dated trend candidates.
  - **Godown & Quality:** Stock levels vs minimums, FEFO expiry watch (`Critical ≤ 3d`, `Soon ≤ 14d`, `Safe`), supplier quality tiering (`Trusted`, `Warn`, `Blacklist`) with copyable WhatsApp drafts (**never sent**).
  - **Climate & Events:** Live **Open-Meteo** weather forecast (with offline fallback) + dated Telangana festival and cricket/IPL event list.
- **Languages:** English (`en`), Telugu (`te`), and Hindi (`hi`) across TriVeda screens, voice, and advisors.

---

## Agents & How They Communicate

All inter-agent communication uses **structured deterministic signals** published to one FastAPI context service (`backend/app/services/triveda/context_bus.py`) — **no LLM-to-LLM chat**.

| Layer | Agents | Role |
| :--- | :--- | :--- |
| **Core Engine** | Evidence Gate, Reconciliation, Scenarios & Decisions, Action Optimizer, Policy Safety Gate (EMA `α = 0.2`), Monitoring | Validate drafts (human confirmation + idempotency), reconcile cash, return `WARN`/`INFORM`/`ASK`/`ABSTAIN`, rank 3–5 feasible actions, reject unsafe policy updates, track telemetry |
| **Market & Supply** | Wholesale Sourcing, Market Trend, Godown Stock, Expiry Watch (FEFO), Supplier Quality | Feed **Finance Advisor**; mark demo records `synthetic: true` with source dates |
| **Climate & Events** | Event & Weather Radar (Open-Meteo + event calendar) | Feeds **Business Advisor**; suggested purchases are forwarded to **Finance Advisor** → Cash-Safety Decision → Action Optimizer |
| **Priority Order** | `1. Cash Safety` → `2. Supplier & Expiry Blocks` → `3. Existing Stock` → `4. Opportunity` | Advisors cannot override deterministic blocks or `ABSTAIN` |

---

## Architecture

```text
[Next.js Web UI — Desktop & Mobile (EN / TE / HI)]
  Overview & Decision Card | Money Trail | Logbook & Khata
  Business & Finance Advisors | Market & Map | Godown & Quality
                        │
                        ▼
[Next.js API Routes (/api/voice/*, /api/ai/ocr-parse)]
  Voice STT/TTS + Gemini Vision OCR (human confirmation gate)
                        │
                        ▼
[FastAPI Backend (http://127.0.0.1:8000/api)]
  ├── TriVeda Integer-Paise Engine (evidence, reconciliation, decisions, actions, policies, monitoring)
  ├── Context Bus (deterministic signals, priority routing, no LLM chat)
  ├── Finance Snapshot & Q&A (real logbook + deduplicated Khata repayments)
  ├── ChromaDB RAG (65 indexed local docs)
  └── LLM/Voice Adapters (Gemini → Nemotron → Offline; ElevenLabs → Sarvam → Browser)
                        │
                        ▼
[Firebase Auth + Firestore (users/{uid}/...) + Local JSON Fallback]
```

---

## Tech Stack

| Component | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | Next.js 16, React, TypeScript, Tailwind CSS, Lucide | Web & mobile-friendly UI, API proxy routes, PWA service worker |
| **Maps & Charts** | Leaflet (OpenStreetMap), Recharts | Telangana wholesale market map and financial charts |
| **Backend** | Python 3.10+, FastAPI, Uvicorn, Pydantic | Deterministic integer-paise math, TriVeda agents, auth, REST APIs |
| **Database & Auth** | Firebase Auth, Cloud Firestore (+ local JSON fallback) | Single user-scoped ledger (`users/{uid}/logbook`, `khata`, `triveda_*`) |
| **RAG** | ChromaDB | Grounded local knowledge retrieval (65 documents) |
| **AI Providers** | Google Gemini (`gemini-3.5-flash-lite` fallback), NVIDIA NIM (`nemotron-3.5-lightning-30b-a3b`) | Advisory explanations, Vision OCR, structured transaction extraction |
| **Voice** | Sarvam AI (`bulbul:v4-flash` TTS / `saaras:v4` STT), ElevenLabs (configured), Browser Web Speech | Multilingual speech input/output (`en`, `te`, `hi`) |
| **Weather** | Open-Meteo API | Live Hyderabad/Telangana forecast with graceful offline fallback |

---

## Setup & Run Commands (Windows PowerShell)

### 1. Prerequisites
- Node.js 20+ (and `npm`)
- Python 3.10+ (tested on Python 3.14.7)

### 2. Install Dependencies
```powershell
# Frontend (repo root)
npm install

# Backend
python -m pip install -r backend/requirements.txt
```

### 3. Configure Environment Variables
Copy `.env.example` to `.env` in the repository root and fill only the keys you have. **Never commit `.env`, `.env.local`, or `backend/.env`.**

### 4. Run Backend & Frontend
```powershell
# Terminal 1 — FastAPI backend (port 8000)
Set-Location backend
$env:DEMO_MODE = "true"   # local demo personas only; keep false in production
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Terminal 2 — Next.js frontend (port 3000)
$env:NEXT_PUBLIC_DEMO_MODE = "true"
$env:NEXT_PUBLIC_API_BASE_URL = "http://127.0.0.1:8000/api"
npm run dev
```

Verify backend health: `http://127.0.0.1:8000/health`  
Open app: `http://127.0.0.1:3000`

---

## Environment Variable Names Only

- **Server-side AI & Voice (root `.env`):** `GEMINI_API_KEY`, `GEMINI_MODEL`, `NVIDIA_API_KEY`, `NVIDIA_MODEL`, `ELEVENLABS_API_KEY`, `ELEVENLABS_TTS_MODEL`, `ELEVENLABS_VOICE_ID`, `SARVAM_API_KEY`, `DATA_GOV_IN_API_KEY`
- **Firebase & App Config:** `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`, `NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`
- **Runtime Settings:** `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_DEMO_MODE`, `DEMO_MODE`, `ALLOWED_ORIGINS`, `CHROMA_PERSIST_DIRECTORY`

---

## Demo Accounts

When `DEMO_MODE=true` (backend) and `NEXT_PUBLIC_DEMO_MODE=true` (frontend), three local preset demo accounts are available on the login screen (no password required; keep `DEMO_MODE=false` in production):

| Persona | Email | Business | Location |
| :--- | :--- | :--- | :--- |
| **Anita Sharma** | `anita.dairy@ruralcred.in` | Sharma Dairy Farm (Dairy Farming) | Warangal, Telangana |
| **Ramesh Kumar** | `ramesh.kirana@ruralcred.in` | Ramesh General & Kirana Store (Kirana) | Khammam, Telangana |
| **Lakshmi Devi** | `lakshmi.handloom@ruralcred.in` | Lakshmi Handlooms & Textiles (Handloom) | Nalgonda, Telangana |

## Quick Demo Steps

1. Open `http://127.0.0.1:3000`, click **Ramesh K. Kirana** under **Demo Accounts**, and accept the consent screen.
2. On **Dashboard**, use **Cash-Safety Check**: enter Counted Cash `4000`, Bill Due `6000`, Possible Prior Payment `2500` → returns **`ASK`** with one question (`Yes, Paid` / `No, Not Paid` / `Unsure`). Click **`Unsure`** → updates to **`ABSTAIN`**.
3. Open **Money Trail** to inspect cash vs UPI/credit totals, click any category to view entries, and test duplicate detection and cash reconciliation.
4. Open **Market & Map** (4 Telangana markets, marked **Synthetic Demo Data**) and **Godown & Quality** (stock levels, FEFO expiry, blacklisted supplier draft labelled **Draft only — never sent**).
5. Open **Financial Advisor** and ask: *"based on my recent transactions can i give a 1000 khata to suresh"*.
6. Open **Business Advisor** to view the **Climate & Events Radar** (Open-Meteo + synthetic event calendar) and **API Limit Bar** (`estimated`).

---

## Tests & Build

```powershell
npx tsc --noEmit
npm run build
npx -y tsx test/voice_tx_extraction.test.ts
npx -y tsx test/ai_providers_mock.test.ts
npx -y tsx test/voice_groq_mock.test.ts
npx -y tsx test/tts_gemini_mock.test.ts
node test/phase1_simulation.test.mjs
python -m pytest backend/tests -q
```

---

## Known Limitations

- **ElevenLabs live calls are NOT verified as passing:** in our latest live test, the configured `ELEVENLABS_API_KEY` returned `HTTP 401 (invalid_api_key)`. Voice currently works live via **Sarvam AI** (`bulbul:v4-flash` TTS + `saaras:v4` STT tested across `en`, `te`, and `hi`) and falls back to browser speech/text.
- **Gemini `gemini-3.8-flash` quota:** the active key returned `HTTP 429` on `gemini-3.8-flash`; text falls back to `gemini-3.5-flash-lite` or **NVIDIA NIM (`nvidia/nemotron-3.5-lightning-30b-a3b`)** and then offline deterministic rules.
- **Synthetic demo data:** wholesale market listings, market trend records, godown/expiry/supplier seed data, and Telangana festival/IPL event windows are curated synthetic datasets labelled `synthetic: true` (live `DATA_GOV_IN_API_KEY` AGMARKNET integration is not yet active).
- **Voice & OCR live tests:** automated accuracy tests used generated Sarvam WAV audio and generated PNG slip images, not real human microphone recordings or photographed handwriting.
- **Hindi localization:** TriVeda screens support `en`, `te`, and `hi`; several legacy sidebar/header labels still fall back to English in Hindi mode.
- **Production deployment:** `DEMO_MODE` defaults to `false`; ensure updated `firestore.rules` are deployed before enabling real Firebase user writes.
