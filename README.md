# Archive | PDF RAG Chatbot

**[Open the live chatbot](https://archive-pdf-chatbot.vercel.app)** · [Run locally](#run-locally) · [Deployment](#deployment) · [API health](https://pdf-rag-chatbot-api-qsam.onrender.com/)

Upload a PDF, read a short overview, and ask follow-up questions in plain language. Archive searches the document for relevant passages and sends them to a language model to generate an answer. This approach is called retrieval-augmented generation (RAG).

## Try it

1. Open the [live demo](https://archive-pdf-chatbot.vercel.app) and choose or drop a PDF with selectable text.
2. Select **Open document**. Read the overview and pick one of the suggested questions, or type your own.
3. Ask a follow-up, copy a formatted answer, or select **Switch PDF** to start over.

For example, a test PDF contained one sentence about the Harbor project. Here is how the live chat handled a follow-up.

| You | Archive |
| --- | --- |
| What is the launch color? | Violet. |
| Which project is that for? | Harbor project. |

Answers stream into the chat as they are generated. The interface supports bold text, lists, light and dark themes, and an expanding input box. The chat hides page tags and retrieved excerpts. You can still ask about specific pages, such as “Compare page 2 with page 5.”

> **Privacy** — Use a non-sensitive PDF for the public demo. Archive sends selected passages, your question, and recent conversation context to Groq. Anyone with your session token can access that session. Keep the token private.

## How it works

[React](frontend/src/App.js) sends the upload to [Flask](app.py). The [retrieval engine](rag_engine.py) uses pypdf to extract text by page and splits it into overlapping passages. It samples up to eight passages across the document for the overview. For ordinary questions, it retrieves up to six passages and uses Groq's `openai/gpt-oss-20b` model by default.

| Environment | Retrieval | Storage |
| --- | --- | --- |
| Live demo on Render | BM25 ranks passages by keyword relevance | [In-memory Python store](memory_store.py) |
| Local default | ChromaDB vector search with LangChain text splitting | Ephemeral ChromaDB collections |

The hosted version uses BM25 to keep memory use low on the free instance. For best results, use names and terms from the PDF. Local vector search can also find related wording. Both modes keep page metadata and support follow-up questions.

## Run locally

The commands below use PowerShell. Use Python 3.12, Node.js 22 with npm, Git, and a [Groq API key](https://console.groq.com/keys).

### 1. Start the backend

```powershell
git clone https://github.com/Kamalani09/pdf-rag-chatbot.git
cd pdf-rag-chatbot
py -3.12 -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Open the new `.env` file and set `GROQ_API_KEY`. Keep it on the backend. If you already have a configured `.env`, skip the copy step.

```powershell
.\venv\Scripts\python.exe app.py
```

Check [localhost:5000](http://localhost:5000/) for a running status. The first vector search setup may download an embedding model.

To match the hosted version, install [requirements-render.txt](requirements-render.txt) in place of [requirements.txt](requirements.txt) and add `RETRIEVAL_MODE=bm25` to `.env` before starting the server.

### 2. Start the frontend

In a second terminal, start from the repository root.

```powershell
cd frontend
npm ci
npm start
```

Open [localhost:3000](http://localhost:3000). The development frontend uses port 5000 for the API. See the [frontend guide](frontend/README.md) for build settings.

## Sessions and limits

Each upload gets its own index and a random bearer token held in the current tab. Reloading loses access. **Switch PDF** revokes the token, and cleanup removes the index after any active request finishes. A server restart clears all sessions.

| Limit | Current setting |
| --- | --- |
| Upload request | 16 MiB including form data, up to 150 pages and 500 passages |
| Session expiry | 30 minutes idle or 2 hours total |
| Server capacity | 20 documents, one upload and four answers in progress at a time |
| Per-minute limits per client IP | 3 upload requests and 15 answer requests |
| Per-minute limits across the server | 10 upload requests and 60 answer requests |
| Chat input | 2,000 characters per question and up to four recent messages |

Scanned image-only PDFs require OCR before upload. Long documents are sampled for summaries. Check important details against the original PDF.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/` | Check service health and revision |
| POST | `/upload` | Send a multipart field named `file` and receive a session token, summary, and suggestions |
| GET | `/status` | Check the current document session |
| POST | `/ask-stream` | Receive server-sent events for a question |
| POST | `/ask` | Receive the answer as JSON |
| POST | `/reset` | Revoke the current session |

Use `Authorization: Bearer <session-token>` for document requests after upload. Both answer routes accept the same JSON body.

```json
{
  "question": "What are the main findings?",
  "history": []
}
```

## Deployment

- **Backend** — [Render](https://pdf-rag-chatbot-api-qsam.onrender.com/) reads [render.yaml](render.yaml) from the repository root. Set `GROQ_API_KEY` as a Render secret. The blueprint selects BM25 and runs Gunicorn with one worker and four threads. Keep a single process and instance because session state lives in memory.
- **Frontend** — [Vercel](https://archive-pdf-chatbot.vercel.app) builds the `frontend` directory using [vercel.json](frontend/vercel.json). Set `REACT_APP_API_URL` to the backend URL without a trailing slash and rebuild after changes. Frontend variables are public.
- **Connecting a fork** — Change `FRONTEND_ORIGIN` in the blueprint to your exact frontend origin, including HTTPS. Keep the Groq key out of Git and Vercel.

The free backend may take time to wake up. If a request fails after inactivity, check the [health endpoint](https://pdf-rag-chatbot-api-qsam.onrender.com/) and retry. If the session expired, upload the PDF again.

## Tests

Run these commands from the repository root with the Python environment and frontend dependencies installed.

```powershell
$env:RETRIEVAL_MODE = "bm25"
.\venv\Scripts\python.exe -m unittest -v test_sessions
Remove-Item Env:RETRIEVAL_MODE
cd frontend
npm test -- --watchAll=false --runInBand
npm run build
```

The backend tests use generated PDFs and mock Groq calls. They cover session isolation, expiration, cleanup during streaming, upload limits, throttling, and passage ranking. Frontend tests cover file selection, formatting, theme switching, copying, and session tokens across streaming, fallback, and reset.
