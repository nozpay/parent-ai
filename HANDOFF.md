# Parent AI — Handoff & Remote Migration Guide

**Date:** 2026-11-28  
**Repository:** `https://github.com/nozpay/parent-ai.git` (`main` branch)  
**Local Workspace (Mac):** `/Users/nihat.ozpay/.gemini/antigravity/scratch/parent-ai`  
**Previous Runtime Device:** Xiaomi Mi 9T (`davinci`) running Termux over Wi-Fi (`192.168.1.2:8022`)

---

## 1. Project Overview & Strict Constraints

**Goal:** Run a 24/7 WhatsApp-to-Telegram school assistant that monitors tracked school WhatsApp groups via Baileys, summarizes real homework and announcements with Google Gemini, and delivers ultra-concise, mobile-readable Turkish summaries to a shared family Telegram supergroup.

### Non-Negotiable Rules
1. **Strictly Read-Only on WhatsApp:** NEVER send messages to WhatsApp school groups.
2. **Zero Hallucination:** Summaries MUST strictly reflect only what is explicitly stated in WhatsApp messages. Never invent teacher names, homework, or dates.
3. **Concrete Homework Details:** Always specify subject, book/fascicle name, page numbers, control/due dates, and reference shared media (e.g., *"Grupta paylaşılan tahta fotoğraflarındaki konu..."* or *"Öğretmenin paylaştığı PDF..."*). If page numbers weren't mentioned in the group, explicitly state `(sayfa/detay belirtilmemiş)`.
4. **Mobile-First Layout (Turkish):** Group summaries by child (`Fatih`, `Kerem`, `Ömer`) with bite-sized bullet points (`📝 Ödevler:` / `📢 Duyuru:`), clean newline spacing, and **no** wide ASCII/Unicode divider lines (`━━━`) that wrap on mobile screens.
5. **Security:** Never commit `.env`, `auth_state/`, or `data/messages.db` to GitHub.

---

## 2. Current State (Exact Snapshot)

### Git State (Local Mac vs GitHub)
- Local `main` is **8+ commits ahead of `origin/main`** (`https://github.com/nozpay/parent-ai.git`).
- Key commits already made locally (ready to push):
  - `bbf0b52` — Group summaries by child (Ömer, Kerem, Fatih) & improve homework extraction
  - `1319101` — Ultra-concise mobile-first daily summary layout + `normalizeMessageContent` in listener
  - `a4cdf67` — Smart weekend lookback (`dailySummary` looks back to Friday 00:00 on Sat/Sun/Mon morning)
  - `3d063ce` — Detailed homework pages/topics in prompt & 3x retry logic for Gemini 503 spikes
  - `0f3f582` — Explicit PDF, document, board photo & concrete task references in summary prompt
  - `663d6f6` — Bite-sized mobile card layout with clean bullets
  - `61f43df` — Removed heavy `━━━` divider lines that wrapped on mobile
  - `153dbc6` — Infinite capped reconnect backoff (max 60s) so Wi-Fi drops don't exit listener
- Uncommitted local changes ready to commit before pushing:
  - `packages/api/src/services/summarize.ts` (anti-hallucination grounding prompt updates)
  - `packages/listener/src/connection.ts` (saves latest QR string to `./latest_qr.txt` for easy headless QR rendering)
  - `HANDOFF.md` (this file)

### Runtime & WhatsApp Auth State
- **Runtime Device:** Stays on the **Xiaomi Mi 9T (`davinci`)** running Termux over Wi-Fi (`192.168.1.2:8022`). Only the Antigravity development workspace is moving to the GitHub remote repo.
- **Current status (VERIFIED WORKING as of 2026-11-28 14:48):**
  - Old corrupted `auth_state/` was deleted and **re-linked cleanly with a fresh WhatsApp QR code**.
  - History sync completed cleanly: **4,820 total messages** in `data/messages.db` (including 25 messages from Nov 27 and 7 messages from Nov 28).
  - Zero `Bad MAC` / `badSession` errors.
  - All 4 tmux services (`api`, `listener`, `telegram`, `cron`) are running on the phone (`~/parent-ai/start.sh` and `~/.termux/boot/start-services.sh` updated).
  - `POST /summary/daily` verified (`4 groups summarized, 0 errors`) and delivered cleanly to Telegram without wrapping divider lines.

---

## 3. Child & School Group Configuration

Configured in `packages/api/src/services/summary.service.ts` (and overridable via `.env`):

| Child | Grade | Env Var | Tracked WhatsApp Groups |
| :--- | :--- | :--- | :--- |
| **Fatih** | 3/E | `GROUPS_FATIH` | `120363315447236605@g.us` (3-E Gazi Ahmet M. P. İlkokulu)<br>`120363343838541442@g.us` (3/E sınıf velileri) |
| **Kerem** | 7/D | `GROUPS_KEREM` | `120363409466041263@g.us` (7/D ÖDEV GRUBU)<br>`120363319916985261@g.us` (KAPTAN 7D SINIFI İNGİLİZCE)<br>`120363315749907618@g.us` (CTESİ ÖĞLEN ORTA)<br>`120363420955440465@g.us` (CTESİ ÖĞLEN ORTA - 2)<br>`120363425873745020@g.us` (KAPTAN AİLESİ)<br>`120363425485465902@g.us` (KAPTAN AİLESİ)<br>`120363411081652606@g.us` (MATEMATİK KURS 2.GRUP) |
| **Ömer** | 8/G (8A1) | `GROUPS_OMER` | `120363412859582428@g.us` (AY YILDIZ TAŞKÖPRÜ 8A1) |

---

## 4. Environment Variables Required (`.env`)

Copy `.env` securely (do **not** commit it to git). Required keys:

```env
GEMINI_API_KEY=<your-gemini-api-key>
GEMINI_MODEL=gemini-3.5-flash-lite
TELEGRAM_BOT_TOKEN=<your-telegram-bot-token>
TELEGRAM_CHAT_ID=<your-telegram-supergroup-chat-id>

GROUPS_OMER=120363412859582428@g.us
GROUPS_KEREM=120363409466041263@g.us,120363319916985261@g.us,120363315749907618@g.us,120363420955440465@g.us,120363425873745020@g.us,120363425485465902@g.us,120363411081652606@g.us
GROUPS_FATIH=120363315447236605@g.us,120363343838541442@g.us
TRACKED_GROUP_IDS=120363315447236605@g.us,120363343838541442@g.us,120363409466041263@g.us,120363319916985261@g.us,120363315749907618@g.us,120363420955440465@g.us,120363425873745020@g.us,120363425485465902@g.us,120363411081652606@g.us,120363412859582428@g.us

API_PORT=3033
API_URL=http://localhost:3033
DB_PATH=./data/messages.db
AUTH_STATE_DIR=./auth_state
```

> **Note on Gemini Models:** `gemini-2.5-flash` and `gemini-2.5-flash-lite` return 404. Use `gemini-3.5-flash-lite` (active & tested) with automatic retry on transient 503 spikes.

---

## 5. Step-by-Step: Push Local Changes to GitHub

From the Mac workspace:

```bash
cd /Users/nihat.ozpay/.gemini/antigravity/scratch/parent-ai
git status
git add packages/api/src/services/summarize.ts packages/listener/src/connection.ts HANDOFF.md
git commit -m "docs: add handoff guide and save latest QR string for headless linking"
git push origin main
```

---

## 6. Step-by-Step: Running on Remote (VPS / Cloud / Docker / Always-On Linux)

Moving off an Android phone (Xiaomi MIUI) to an always-on Linux/VPS/Docker host eliminates battery-killer shutdowns and Wi-Fi sleep disconnects permanently.

### Option A: Docker Compose (Recommended for Remote Linux/VPS)
1. Clone the repo on the remote server:
   ```bash
   git clone https://github.com/nozpay/parent-ai.git
   cd parent-ai
   ```
2. Create `.env` with the keys from Section 4.
3. Start the 4 core services (`api`, `listener`, `telegram`, `cron`):
   ```bash
   docker compose up -d --build api listener telegram cron
   ```
4. View the WhatsApp QR code in listener logs (or render `./latest_qr.txt` to PNG):
   ```bash
   docker compose logs -f listener
   ```
5. Scan QR from WhatsApp → **Linked Devices → Link a Device** (remove any old linked device first).

### Option B: Direct Node.js + `tmux` / `pm2` (No Docker)
1. Prerequisites: Node.js 20+ (`npm install` & `npm run build` or run with `tsx`).
2. Start all 4 services:
   ```bash
   npm install
   # Run in tmux or pm2:
   npm run dev:api       # Port 3033
   npm run dev:listener  # WhatsApp Baileys + control server on 127.0.0.1:3034
   npm run dev:telegram  # Telegram bot (@OzpayParentBot) long polling
   npm run dev:cron      # Polls /cron-jobs every 60s (daily-summary enabled at 20:00)
   ```

---

## 7. Next Steps for the Remote Agent / Continuing Session

1. **Verify Push:** Confirm `origin/main` has all latest commits up to `HANDOFF.md`.
2. **Deploy & Boot Services on Remote:** Start `api`, `listener`, `telegram`, and `cron` on the remote host with `.env` configured (ensure timezone `TZ=Europe/Istanbul` so the 20:00 daily cron fires at 20:00 Turkey time!).
3. **Link WhatsApp (Fresh QR):**
   - Ensure `auth_state/` is empty on first boot.
   - Generate QR PNG from `latest_qr.txt` (via `npx -y qrcode -w 500 -o whatsapp_qr.png "$(cat latest_qr.txt)"`) and have the user scan it from the primary phone.
   - Wait 15–30 seconds for `messaging-history.set` to complete and verify tracked group messages in `data/messages.db`.
4. **Verify End-to-End:**
   - Send `/status` in Telegram → confirm tracked groups and updated message count.
   - Send `/summary` in Telegram → confirm accurate, zero-hallucination, mobile-formatted Turkish summary covering Fatih, Kerem, and Ömer.
5. **Decommission Old Phone Listener (Important!):**
   - Stop `parent-ai` on the Xiaomi phone (`ssh -p 8022 192.168.1.2 "~/parent-ai/stop.sh"`) so two Telegram bot instances never compete with 409 Conflict errors and two WhatsApp listeners don't collide.
