<div align="center">

# A.ttunement I.nsight

**Guided reflective coaching & wellbeing practice — in live voice or text.**

[![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![OpenAI Realtime](https://img.shields.io/badge/Voice-OpenAI_Realtime_WebRTC-111827?style=flat-square&logo=openai&logoColor=white)](docs/realtime-architecture.md)
[![Frontend](https://img.shields.io/badge/Frontend-Vanilla_ES_Modules-2E7D32?style=flat-square)](index.html)
[![Playwright](https://img.shields.io/badge/E2E-Playwright-45ba4b?style=flat-square&logo=playwright&logoColor=white)](tests/coaching-overhaul.spec.js)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

<p>
  <a href="#visual-tour">Screenshots</a> •
  <a href="#built-in-scenarios">Scenarios</a> •
  <a href="#try-it-locally">Quick Start</a> •
  <a href="#architecture">Architecture</a> •
  <a href="#testing">Testing</a> •
  <a href="#production-deployment">Deployment</a>
</p>

<br />

<img src="docs/screenshots/client-workspace-light.webp" alt="A.ttunement I.nsight Client Workspace" width="100%" />

</div>

---

## Why A.ttunement I.nsight?

**A.ttunement I.nsight** is a full-stack reflective coaching suite designed for short, focused 5-minute wellbeing and relationship practice sessions. Pick what you need right now — from a mindful pause to repairing a conflict — and work through a real moment from your day with an AI reflection coach via **live WebRTC voice** or **text chat**.

Rather than generic chatbot replies, every session is grounded in a structured scenario and evaluation bundle:

- **Voice-first or text-first, seamlessly switchable** — Talk naturally over direct browser-to-OpenAI WebRTC audio, or type at your own pace with full transcript continuity.
- **Live Reflection Momentum & Guide** — Real-time coaching cues track concept understanding and reflection depth without competitive scoring or gamified pressure.
- **Fresh on replay** — Deterministic replay variations give 6 of the 8 built-in scenarios 3 distinct angles (e.g., *Body Cue*, *Busy Transition*, *Judgment Reset*) so returning to a skill stays engaging.
- **Built-in Admin Studio** — Author new scenario-and-evaluation bundles from uploaded source materials (`.txt`, `.md`, `.csv`, `.json`, `.pdf`, `.docx`, `.pptx`, `.xlsx`, `.xlsm`, images, audio, or video), run content & evidence review, export `.docx` review packets, preview drafts live, and approve for client release.

> **Note:** A.ttunement I.nsight is built for skill-based reflective coaching and everyday wellbeing practice. It does not provide therapy, clinical diagnosis, or crisis counseling.

---

## Visual Tour

### Live Coaching Session & Real-Time Reflection Guide
Practice in text or switch on live WebRTC voice mode with a 5-minute countdown ring *(text session shown)*. As you reflect, the sidebar updates **Reflection Momentum**, gentle **Next Best Focus** prompts, and your **Reflection Guide** coverage in real time.

<img src="docs/screenshots/client-live-session.webp" alt="Live coaching session with voice controls, transcript, and real-time reflection guide" width="100%" />

### Post-Session Reflection Summary
Ending a session produces a calm, report-style summary highlighting communication reflection, concept mastery, reflection progress, and cleared session variations.

<img src="docs/screenshots/post-session-summary.webp" alt="Post-session reflection summary report" width="100%" />

### Light & Dark Mode
Switch between a soft sage light theme and a high-contrast forest dark theme at any time, with automatic `prefers-color-scheme` support and persisted preferences.

<img src="docs/screenshots/client-dark-mode.webp" alt="A.ttunement I.nsight Client Workspace in Dark Mode" width="100%" />

### Admin Scenario Studio & Content Review
Teams and coaches can author combined scenario-and-evaluation bundles in `admin.html`, ingest reference files, review evidence quality, export Word (`.docx`) content-review reports, preview sessions before publishing, and manage client-facing approval.

<img src="docs/screenshots/admin-studio.webp" alt="Admin Scenario Builder and Content Review workspace" width="100%" />

---

## Built-in Scenarios

A.ttunement I.nsight ships with **8 approved coaching scenarios** (each paired with a structured evaluation rubric; 6 include 3 deterministic replay variations):

| Today's Focus | Scenario | Domain | Difficulty | Core Concept | Replay Variations |
| :--- | :--- | :--- | :--- | :--- | :---: |
| 🌿 Feel calmer | **Mindful Pause** | Core Wellbeing | Beginner | Mindfulness | 3 |
| ⚖️ Make a decision | **Values Clarity** | Core Wellbeing | Intermediate | Values clarity | 3 |
| 🌊 Reframe stress | **Stress Reframing** | Core Wellbeing | Intermediate | Stress reframing | 3 |
| 🔁 Start a tiny habit | **Tiny Habit Change** | Core Wellbeing | Beginner | Habit change | 3 |
| 🤍 Be kinder to myself | **Positive Affirmations** | Core Wellbeing | Beginner | Positive affirmations | 3 |
| 👂 Listen before responding | **Listening Before Responding** | Relationship Wellbeing | Beginner | Listening before responding | — |
| 🤝 Repair a conflict | **Repair After Conflict** | Relationship Wellbeing | Intermediate | Repair after conflict | — |
| 🔍 Untangle a worry | **Untangle a Worry** | Core Wellbeing | Intermediate | Thought examination | 3 |

---

## Try It Locally

### Prerequisites

- **Python 3.11+**
- An **OpenAI API key** with access to the configured chat (`gpt-5.5`), realtime (`gpt-realtime-2`), transcription (`gpt-4o-transcribe`), and optional avatar image (`gpt-image-1.5`) models
- **Node.js 20+** *(optional — only needed to run the npm/Playwright test scripts)*

### 1. Clone and install Python dependencies

```bash
git clone https://github.com/tharanee-bit/Attunement-Insight.git
cd Attunement-Insight

python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

### 2. Configure your local `.env`

Copy `.env.example` and adjust it for local development:

```bash
cp .env.example .env
```

Update `.env` with your real OpenAI key (values containing placeholder prefixes like `sk-your-` are rejected at startup) and local settings. Leave `AUTH_COOKIE_DOMAIN` empty locally so session cookies work on `127.0.0.1`:

```dotenv
OPENAI_API_KEY=<add-your-openai-api-key-here>
ATTUNEMENT_INSIGHT_ENV=local
LOGIN_USERNAME=<add-demo-username-here>
LOGIN_PASSWORD=<add-demo-password-here>
AUTH_COOKIE_DOMAIN=

PUBLIC_BASE_URL=http://127.0.0.1:8080
ALLOWED_ORIGINS=http://127.0.0.1:8080
ATTUNEMENT_INSIGHT_DATA_DIR=.local-data

UVICORN_HOST=127.0.0.1
UVICORN_PORT=8000
UVICORN_RELOAD=true
```

### 3. Point the local frontend at the local API

In [`runtime-config.js`](runtime-config.js), set `apiBase` to your local FastAPI server while developing locally:

```js
window.ATTUNEMENT_INSIGHT_CONFIG = window.ATTUNEMENT_INSIGHT_CONFIG || {
  apiBase: 'http://127.0.0.1:8000',
  learnerAppPath: '',
  adminAppPath: ''
};
```

> Production uses same-origin routing via nginx (`apiBase: ''`). Revert `runtime-config.js` before committing, or mark it locally with `git update-index --skip-worktree runtime-config.js`.

### 4. Start the backend and frontend

In terminal 1 (FastAPI backend):

```bash
source .venv/bin/activate
python server.py
```

In terminal 2 (static frontend):

```bash
python3 -m http.server 8080 --bind 127.0.0.1
```

> **Windows note:** If Python's built-in `http.server` serves `.js` files as `text/plain` due to Windows registry MIME mappings, ES module imports will fail — use a static server such as `npx serve -l 8080` instead.

### 5. Open the app

- **Client Workspace:** `http://127.0.0.1:8080/`
- **Admin Studio:** `http://127.0.0.1:8080/admin.html`

Use `127.0.0.1` rather than `localhost` (or add both origins to `ALLOWED_ORIGINS` in `.env`) so CORS headers and session cookies match. Sign in with the `LOGIN_USERNAME` and `LOGIN_PASSWORD` from your `.env` file, pick a focus card, and start a session.

> **Tip for Voice Mode:** Live WebRTC microphone support works best in Chrome or Edge. Headphones are recommended to avoid echo-triggered cutoffs.

---

## Architecture

A.ttunement I.nsight uses a **hybrid architecture**: WebRTC handles low-latency live voice media directly between the browser and OpenAI, while FastAPI over HTTP handles authentication, scenario state, reflection scoring, text chat fallback, and admin workflows.

```mermaid
flowchart LR
  Browser["Browser Client<br/>(index.html / admin.html)"]
  API["FastAPI Backend<br/>(server.py)"]
  OAI_HTTP["OpenAI API<br/>(Chat, Scoring, Authoring)"]
  OAI_RTC["OpenAI Realtime<br/>(WebRTC Media + Data Channel)"]

  Browser -- "HTTP (Auth, Scenarios, Text Chat,<br/>Reflection Scoring, Realtime Secret)" --> API
  API -- "Responses & Client Secret" --> OAI_HTTP
  Browser <-- "Direct WebRTC Audio & Events" --> OAI_RTC
```

See [`docs/realtime-architecture.md`](docs/realtime-architecture.md) for the full transport boundary, voice session lifecycle, and reconnection contract.

---

## Project Structure

```text
Attunement-Insight/
├── index.html                        # Client portal & live coaching workspace
├── admin.html                        # Admin scenario builder & content review studio
├── styles.css                        # Light/dark theme design system
├── app.js, app-*.js                  # Modular client UI, voice/WebRTC, scoring & summaries
├── admin.js, admin-*.js              # Admin authoring, evidence ledger & export UI
├── server.py                         # FastAPI control plane & OpenAI integration
├── attunement_insight_backend/       # Auth, config, realtime, reflection guide & storage modules
├── scenarios/                        # 8 built-in coaching scenario JSON bundles
├── evaluations/                      # Paired reflection guide evaluation rubrics
├── deploy/                           # Production Docker Compose & nginx configuration
├── docs/                             # Architecture docs & README screenshots
├── test_server_coaching_overhaul.py  # Backend unittest suite
└── tests/coaching-overhaul.spec.js   # Playwright E2E, contrast & dark-mode tests
```

---

## Testing

### Backend tests

Run the Python `unittest` suite directly or via npm:

```bash
npm test
# or
python3 -m unittest -v test_server_coaching_overhaul.py
```

### Browser / E2E tests

Install Playwright dev dependencies and run the browser suite (covers reflection scoring, session flow, dark mode, and WCAG text-contrast checks):

```bash
npm install
npx playwright install chromium
npm run test:playwright
```

---

## Production Deployment

Production runs as a Docker Compose stack (FastAPI backend + internal nginx container) behind a VPS edge router with TLS, private backend networking, and Basic Auth protection on the admin host.

- Overview: [`deploy/README.md`](deploy/README.md)
- Full VPS setup, secrets, and deployment guide: [`deploy/production/README.md`](deploy/production/README.md)

---

## License

This project's source code is licensed under the [MIT License](LICENSE). Bundled web fonts in [`assets/fonts/`](assets/fonts/) remain subject to their respective font licenses (see [`assets/fonts/OFL-Epilogue.txt`](assets/fonts/OFL-Epilogue.txt) for Epilogue; Satoshi is licensed under the ITF Free Font License).
