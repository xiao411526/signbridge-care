# SignBridge Care

**Two-Way ASL Communication Bridge for Clinics, Pharmacies & Urgent Service Desks** — built for **The IRIS 5 Hackathon** (Sign-Speak).

- **Live Demo:** https://signbridge-care.rock-xiao8888.workers.dev
- **Accessibility Notice:** SignBridge Care is designed to bridge urgent front-desk communication (check-in, allergy alerts, pharmacy dosage instructions) while awaiting a certified human ASL interpreter.

## Why SignBridge Care?
At urgent clinics, pharmacies, and public service desks, Deaf patients frequently face immediate communication barriers before a human interpreter arrives—especially for high-stakes details like medication allergies or dosage schedules. SignBridge Care delivers a **zero-install, WCAG AAA accessible, Deaf-first two-way desk** powered end-to-end by the **Sign-Speak IRIS 5** platform.

## Sign-Speak API Endpoints Used
| Feature | SignBridge Route | Sign-Speak Endpoint | Model |
|---|---|---|---|
| ASL Video -> English + VTT | `POST /api/translate`, `GET /api/translate/:id` | `/v1/files` + `/v1/sign/translations` | `iris.5.glance` (default), `iris.5.glimpse`, `iris.5.view`, `iris.5.gaze` |
| Live WebRTC Real-Time ASL | `POST /api/realtime/secret` -> browser WHIP | `/v1/realtime/client_secrets` + `/v1/realtime/calls` | `iris.5.*` with Sign Activity Detection |
| English -> ASL Signing Avatar | `POST /api/generate`, `GET /api/generate/:id` | `/v1/sign/generations` | `slg.3.md` (720p) |
| Recognized ASL -> Spoken Audio | `POST /api/speech` | `/v1/audio/speech` | `tts.1` (`audio/mpeg`) |
| Staff Voice -> Text -> ASL | `POST /api/transcribe`, `GET /api/transcribe/:id` | `/v1/audio/transcriptions` | `asr.1` |

## Deaf-First Accessibility Design
- **WCAG AAA High-Contrast Mode** toggle (pure black/white/yellow palette with 3px focus rings).
- **Visual Flash Alerts** toggle — flashes a subtle teal screen border & banner whenever an IRIS 5 translation or ASL avatar completes, removing reliance on audio notifications.
- **One-Click Real Clinical ASL Samples** (`/samples/intake.mp4` & `/samples/pharmacy.mp4`) so judges and staff can test live IRIS 5 recognition immediately without a webcam.
- **Bilingual Session Timeline & Export** — chronological patient/staff log with 1-click **Export Markdown** and **Export WebVTT Captions**.

## Architecture
Single **Cloudflare Worker** (`src/worker.js` + `src/frontend.js`) serving both the zero-dependency frontend UI and secure `/api/*` proxy routes. Your `SIGN_SPEAK_API_KEY` stays strictly in Cloudflare Worker secrets—never exposed to the browser or committed to git.

## Local Development & Deployment
```bash
# Run unit tests (Node 20+)
npm test

# Run locally with Wrangler
npx wrangler dev

# Deploy to Cloudflare Workers
npx wrangler secret put SIGN_SPEAK_API_KEY
npx wrangler deploy
```
