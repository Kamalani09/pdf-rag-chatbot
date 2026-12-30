import io
import unittest
from unittest.mock import patch
from pypdf import PdfWriter
from pypdf.generic import DictionaryObject, NameObject, DecodedStreamObject

import app as api


def pdf(word):
    writer = PdfWriter()
    page = writer.add_blank_page(width=300, height=300)
    font = DictionaryObject({NameObject("/Type"): NameObject("/Font"),
                             NameObject("/Subtype"): NameObject("/Type1"),
                             NameObject("/BaseFont"): NameObject("/Helvetica")})
    page["/Resources"][NameObject("/Font")] = DictionaryObject({NameObject("/F1"): font})
    stream = DecodedStreamObject()
    stream.set_data(f"BT /F1 12 Tf 10 100 Td ({word}) Tj ET".encode())
    page[NameObject("/Contents")] = stream
    result = io.BytesIO()
    writer.write(result)
    result.seek(0)
    return result


class Isolation(unittest.TestCase):
    def setUp(self):
        for window in api.windows.values():
            window.clear()
        self.http = api.app.test_client()
        self.addCleanup(patch.stopall)
        patch.object(api.rag, "GROQ_API_KEY", "test-secret").start()
        self.post = patch.object(api.rag.requests, "post", side_effect=RuntimeError("test-secret")).start()
        self.addCleanup(self.cleanup_docs)

    def cleanup_docs(self):
        for token in list(api.documents):
            self.http.post("/reset", headers={"Authorization": "Bearer " + token})

    def upload(self, word):
        r = self.http.post("/upload", data={"file": (pdf(word), "same.pdf")})
        self.assertEqual(r.status_code, 200, r.data)
        self.assertNotIn(b"test-secret", r.data)
        return {"Authorization": "Bearer " + r.json["token"]}

    def test_isolation(self):
        a, b = self.upload("violet"), self.upload("orange")
        self.assertEqual(self.http.get("/status").json, {"status": False})
        for path in ["/ask", "/ask-stream"]:
            self.assertEqual(self.http.post(path, json={"question": "page 1"}).status_code, 401)
        for headers, word, other in [(a, "violet", "orange"), (b, "orange", "violet")]:
            with self.http.post("/ask-stream", headers=headers, json={"question":"page 1"}) as r:
                self.assertIn(word.encode(), r.data)
                self.assertNotIn(other.encode(), r.data)
                self.assertNotIn(b"test-secret", r.data)
            r = self.http.post("/ask", headers=headers, json={"question":"page 1"})
            self.assertEqual(r.status_code, 502)
            self.assertNotIn(b"test-secret", r.data)
            self.assertIn(word, self.post.call_args.kwargs["json"]["messages"][-1]["content"])
        self.http.post("/reset", headers=a)
        self.assertFalse(self.http.get("/status", headers=a).json["status"])
        self.assertTrue(self.http.get("/status", headers=b).json["status"])
        self.assertEqual(api.rag.client.count_collections(), 1)
        with patch.object(api, "IDLE_SECONDS", 0):
            self.assertEqual(self.http.post("/ask", headers=b, json={"question":"test"}).status_code, 401)
            api.sweep()
        self.assertEqual(api.rag.client.count_collections(), 0)

    def test_stream_reset(self):
        headers = self.upload("purple")
        r = self.http.post("/ask-stream", headers=headers, json={"question":"page 1"})
        self.http.post("/reset", headers=headers)
        self.assertEqual(api.rag.client.count_collections(), 1)
        r.close()
        self.assertEqual(api.rag.client.count_collections(), 0)

    def test_invalid(self):
        r = self.http.post("/upload", data={"file": (io.BytesIO(b"%PDF-broken"), "../name.pdf")})
        self.assertEqual(r.status_code, 422)
        self.assertEqual(api.rag.client.count_collections(), 0)
        with patch.object(api.rag, "GROQ_API_KEY", None):
            self.assertEqual(self.http.post("/upload").status_code, 503)
        r = self.http.get("/status", headers={"Origin":"https://unrelated.example"})
        self.assertNotIn("Access-Control-Allow-Origin", r.headers)
        self.assertEqual(r.headers["Cache-Control"], "no-store")

    def test_capacity_and_absolute_expiry(self):
        headers = self.upload("violet")
        with patch.object(api, "MAX_DOCUMENTS", 1):
            self.assertEqual(self.http.post("/upload").status_code, 503)
            doc = next(iter(api.documents.values()))
            doc.created -= api.LIFETIME_SECONDS
            self.assertFalse(self.http.get("/status", headers=headers).json["status"])
            self.assertEqual(self.http.post("/ask", headers=headers, json={"question":"test"}).status_code, 401)
            self.upload("orange")
            self.assertEqual(len(api.allocated), 1)

    def test_limits(self):
        with patch.dict(api.limits, {"ask": (1, 2), "upload": (1, 2)}):
            self.assertEqual(self.http.post("/ask", json={"question":"x"*2001}).status_code, 400)
            self.assertEqual(self.http.post("/ask-stream").status_code, 429)
            self.assertEqual(self.http.post("/ask", environ_base={"REMOTE_ADDR":"192.0.2.1"}).status_code, 400)
            self.assertEqual(self.http.post("/ask", environ_base={"REMOTE_ADDR":"192.0.2.2"}).status_code, 429)
            self.http.post("/upload")
            self.assertEqual(self.http.post("/upload").status_code, 429)
            api.windows["upload"][0] = (0, "127.0.0.1")
            self.assertEqual(self.http.post("/upload").status_code, 400)

    def test_large_pdf_cleanup(self):
        with patch.object(api.rag, "PdfReader") as reader:
            reader.return_value.pages = [None] * 151
            result = self.http.post("/upload", data={"file": (pdf("big"), "big.pdf")})
            self.assertEqual(result.status_code, 413)
            self.assertFalse(api.allocated)
            self.post.assert_not_called()

    def test_lightweight_ranking(self):
        with patch.object(api.rag, "LIGHTWEIGHT", True):
            headers = self.upload("violet")
            name = next(iter(api.documents.values())).name
            collection = api.rag.client.get_collection(name=name)
            collection.add(ids=["extra"], documents=["orange blossom"], metadatas=[{"page": 2}], embeddings=[[1.0]])
            context, sources = api.rag.retrieve_context("What is orange?", name, n_results=1)
            self.assertEqual(sources[0]["page"], 2)
            self.assertIn("orange blossom", context)
            self.http.post("/reset", headers=headers)
