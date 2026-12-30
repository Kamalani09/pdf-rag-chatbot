from collections import deque
import os
import secrets
import threading
import time
from dataclasses import dataclass, field

from flask import Flask, Response, jsonify, request
from flask_cors import CORS

import rag_engine as rag

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024
origins = os.getenv("FRONTEND_ORIGIN", "http://localhost:3000,http://127.0.0.1:3000").split(",")
CORS(app, origins=[origin.strip() for origin in origins],
     allow_headers=["Authorization", "Content-Type"], methods=["GET", "POST"])

IDLE_SECONDS = 30 * 60
LIFETIME_SECONDS = 2 * 60 * 60
MAX_DOCUMENTS = 20
upload_slot = threading.BoundedSemaphore(1)
answer_slots = threading.BoundedSemaphore(4)
allocated = set()
# Sliding windows are bounded by the global limit, even with many distinct IPs.
windows = {"upload": deque(), "ask": deque()}
limits = {"upload": (3, 10), "ask": (15, 60)}


@app.before_request
def throttle():
    if request.method != "POST" or request.endpoint not in ("upload_pdf", "ask"):
        return
    kind = "ask" if request.endpoint == "ask" else "upload"
    window = windows[kind]
    personal, total = limits[kind]
    with lock:
        now = time.monotonic()
        while window and window[0][0] <= now - 60:
            window.popleft()
        if len(window) >= total or sum(ip == request.remote_addr for _, ip in window) >= personal:
            return jsonify(success=False, error="Request limit reached. Try again in a minute."), 429, {"Retry-After": "60"}
        window.append((now, request.remote_addr))


@dataclass
class Document:
    name: str
    info: dict
    last_used: float = field(default_factory=time.monotonic)
    active: int = 0
    removed: bool = False
    created: float = field(default_factory=time.monotonic)

    def expired(self, now):
        return (now - self.created >= LIFETIME_SECONDS or
                (not self.active and now - self.last_used >= IDLE_SECONDS))


# One threaded server process owns both the registry and the ephemeral passage store.
documents = {}
pending_deletes = set()
lock = threading.Lock()
cleaner = None


def discard(name):
    try:
        rag.client.delete_collection(name=name)
        with lock:
            allocated.discard(name)
    except Exception:
        with lock:
            pending_deletes.add(name)
        app.logger.warning("Index cleanup will be retried.")


def sweep():
    with lock:
        expired = list(pending_deletes)
        pending_deletes.clear()
        now = time.monotonic()
        for token, doc in list(documents.items()):
            if not doc.active and doc.expired(now):
                expired.append(documents.pop(token).name)
    for name in expired:
        discard(name)


def cleanup_loop():
    while True:
        time.sleep(60)
        sweep()


def start_cleaner():
    global cleaner
    with lock:
        if cleaner is None:
            cleaner = threading.Thread(target=cleanup_loop, daemon=True)
            cleaner.start()


def access_token():
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    return token if scheme.lower() == "bearer" else ""


def acquire():
    with lock:
        doc = documents.get(access_token())
        if not doc or doc.expired(time.monotonic()):
            return None
        doc.active += 1
        return doc


def release(doc):
    with lock:
        doc.active -= 1
        doc.last_used = time.monotonic()
        delete = doc.removed and not doc.active
    if delete:
        discard(doc.name)


@app.after_request
def private_response(response):
    response.headers["Cache-Control"] = "no-store"
    return response


@app.errorhandler(413)
def oversized(_):
    return jsonify(success=False, error="Upload a smaller PDF. The request limit is 16 MB."), 413


@app.get("/")
def home():
    return jsonify(status="running", revision=os.getenv("RENDER_GIT_COMMIT", "local")[:7])


@app.post("/upload")
def upload_pdf():
    if not rag.GROQ_API_KEY:
        return jsonify(success=False, error="The model service is not configured."), 503
    if not upload_slot.acquire(blocking=False):
        return jsonify(success=False, error="Another PDF is processing. Try again shortly."), 503
    try:
        sweep()
        with lock:
            if len(allocated) >= MAX_DOCUMENTS:
                return jsonify(success=False, error="Document capacity reached. Try again later."), 503
        return index_upload()
    finally:
        upload_slot.release()


def index_upload():
    file = request.files.get("file")
    if not file or not file.filename.lower().endswith(".pdf") or file.read(5) != b"%PDF-":
        return jsonify(success=False, error="Choose a valid PDF."), 400
    file.seek(0)
    start_cleaner()
    name = "doc_" + secrets.token_hex(16)
    created = False
    try:
        rag.client.create_collection(name=name)
        created = True
        with lock:
            allocated.add(name)
        chunks = rag.process_pdf(file.stream, name)
        insights = rag.generate_summary_and_questions(name)
        info = dict(filename=file.filename, chunks=chunks, **insights)
        token = secrets.token_urlsafe(32)
        with lock:
            documents[token] = Document(name, info)
        return jsonify(success=True, token=token, chunks_created=chunks, **info)
    except Exception as exc:
        if created:
            discard(name)
        if isinstance(exc, rag.DocumentLimit):
            return jsonify(success=False, error=str(exc)), 413
        return jsonify(success=False, error="Could not index this PDF. Check that it contains readable text and is not encrypted."), 422


@app.post("/ask")
@app.post("/ask-stream")
def ask():
    if request.content_length and request.content_length > 128 * 1024:
        return jsonify(success=False, error="Question or history too large."), 413
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get("question"), str) or not data["question"].strip():
        return jsonify(success=False, error="Enter a question."), 400
    question = data["question"].strip()
    if len(question) > 2000:
        return jsonify(success=False, error="Keep questions under 2,000 characters."), 400
    history = data.get("history", [])
    if not isinstance(history, list) or len(history) > 4 or any(
        not isinstance(turn, dict) or not isinstance(turn.get("content"), str)
        or len(turn["content"]) > 4000 or turn.get("role") not in ("assistant", "user") for turn in history
    ):
        return jsonify(success=False, error="Invalid conversation."), 400
    doc = acquire()
    if not doc:
        return jsonify(success=False, error="Session expired. Upload your PDF again."), 401
    if not answer_slots.acquire(blocking=False):
        release(doc)
        return jsonify(success=False, error="All answer slots are busy. Please retry shortly."), 503

    def finish():
        answer_slots.release()
        release(doc)

    if request.path == "/ask-stream":
        def events():
            try:
                yield from rag.ask_pdf_stream(question, doc.name, history[-4:])
            except Exception:
                yield 'data: {"type":"error","error":"Answer unavailable."}\n\n'

        response = Response(events(), mimetype="text/event-stream")
        response.call_on_close(finish)
        return response
    try:
        return jsonify(success=True, **rag.ask_pdf(question, doc.name, history[-4:]))
    except Exception:
        return jsonify(success=False, error="Answer unavailable. Please retry."), 502
    finally:
        finish()


@app.post("/reset")
def reset():
    with lock:
        doc = documents.pop(access_token(), None)
        if doc:
            doc.removed = True
        delete = doc and not doc.active
    if delete:
        discard(doc.name)
    return jsonify(success=True)


@app.get("/status")
def status():
    with lock:
        doc = documents.get(access_token())
        if doc and not doc.expired(time.monotonic()):
            return jsonify(status=True, **doc.info)
    return jsonify(status=False)


if __name__ == "__main__":
    app.run(port=5000, debug=False)
