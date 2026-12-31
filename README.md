# Axiom — Your Personal AI Assistant

A self-contained personal assistant web app. It works immediately with a built-in **offline Demo brain**, and you can switch it to a real AI model (OpenAI, Claude, Gemini, or a local Ollama model) from **Settings → Brain** without changing the interface.

## Run it

```bash
cd /home/user/my-ai
python3 -m http.server 8000 --bind 0.0.0.0
```

Then open `http://localhost:8000`. You can also open `index.html` directly in a browser — no build step or dependencies required.

## What the built-in Demo brain does

- **Tasks** — "add task review report", "show tasks", "complete task 2", "delete task 1"
- **Memory** — "remember that my deadline is Friday", "what do you remember?", "forget my deadline"
- **Notes / knowledge** — paste text or upload a text file under **Notes**, then ask "what did I write about the budget?" The Demo brain retrieves relevant saved excerpts locally.
- **Math** — "15% of 240", "(12 + 8) * 3", "sqrt(144)" (safe parser, no `eval`)
- **Conversions** — "convert 10 km to miles", "98 f to c", "5 kg to lb"
- **Drafting** — "write a short professional email to Ama about the meeting"
- **Planning** — "make a plan for learning Python"
- **Decisions** — "should I take the new role?"
- **Summaries** — "summarize: <paste long text>" (extractive, offline)
- **Time & date** — "what time is it?" (uses your configured city/timezone)
- **Commands** — `/help`, `/tasks`, `/memory`, `/notes`, `/clear`, `/settings`
- **Voice** — the microphone button uses browser speech recognition when available; **Listen** on a reply uses browser speech synthesis. Enable automatic read-aloud in **Settings → Identity & tone**. These optional browser services may use a network or a system voice, depending on the browser.

Everything (conversations, tasks, memories, notes, settings) is stored in your browser's `localStorage`. Export it anytime from **Settings → Data**, and use **Import data** to restore a validated JSON backup.

## Optional Supabase cloud sync

A free Supabase project named **axiom** was created in **eu-west-1** for this app. The database table and owner-only row-level security policies are in `supabase-schema.sql`.

1. Open **Settings → Cloud sync · Supabase**.
2. Create an account or sign in with your Supabase email and password. Email confirmation is enabled; the local confirmation redirect is `http://localhost:8000`.
3. Use **Back up to cloud**, **Restore from cloud**, or **Sync now**. Sync compares timestamps and asks before replacing newer local data.

The browser uses only the Supabase publishable key and the signed-in user's access token. Provider API keys are excluded from cloud uploads and preserved locally during restore. Never put Supabase service/secret keys in this browser app. If you deploy Axiom to another origin, update Supabase Auth's site URL and redirect allow list for that origin.

## Upgrading to a live model

1. Open **Settings → Brain**.
2. Pick a provider and enter the model name and API key (or base URL for Ollama).
3. Click **Test connection**, then **Save changes**.

| Provider | Default model | Notes |
| --- | --- | --- |
| OpenAI / compatible | `gpt-4o-mini` | Works with any OpenAI-compatible endpoint via Base URL |
| Anthropic | `claude-3-5-haiku-latest` | Uses browser direct-access header; CORS required |
| Gemini | `gemini-2.0-flash` | API key sent to Google's API |
| Ollama | `llama3.2` | Local server; enable `OLLAMA_ORIGINS` for your browser origin |

API keys stay in your browser and are sent only to the provider you select. By default the chat app makes **no network requests**; optional browser voice services and live providers are the exceptions.

## Files

- `index.html` — layout and settings dialog
- `styles.css` — dark/light themes and responsive UI
- `brain.js` — modular brain: demo engine + provider adapters + system prompt builder
- `cloud.js` — optional Supabase authentication, session refresh, backup, and restore
- `app.js` — state, localStorage persistence, chat UI, slash commands, export, and cloud controls
- `supabase-schema.sql` — cloud-state table and row-level security policies
