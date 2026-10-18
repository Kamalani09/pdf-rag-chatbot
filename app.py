from flask import Flask, request, jsonify
from flask_cors import CORS
import os
from rag_engine import process_pdf, ask_pdf

app = Flask(__name__)
CORS(app)

UPLOAD_FOLDER = "uploads"
os.makedirs(UPLOAD_FOLDER, exist_ok=True)

# Track whether a PDF has been processed yet
pdf_ready = {"status": False, "filename": None, "chunks": 0}


@app.route("/")
def home():
    return jsonify({
        "status": "running",
        "message": "PDF RAG Chatbot API is live!",
        "pdf_loaded": pdf_ready["status"]
    })


@app.route("/upload", methods=["POST"])
def upload_pdf():
    try:
        if "file" not in request.files:
            return jsonify({"success": False, "error": "No file uploaded"}), 400

        file = request.files["file"]

        if file.filename == "":
            return jsonify({"success": False, "error": "No file selected"}), 400

        if not file.filename.lower().endswith(".pdf"):
            return jsonify({"success": False, "error": "Only PDF files allowed"}), 400

        # Save the uploaded file
        filepath = os.path.join(UPLOAD_FOLDER, file.filename)
        file.save(filepath)

        # Process it through the RAG pipeline
        num_chunks = process_pdf(filepath)

        pdf_ready["status"] = True
        pdf_ready["filename"] = file.filename
        pdf_ready["chunks"] = num_chunks

        return jsonify({
            "success": True,
            "filename": file.filename,
            "chunks_created": num_chunks,
            "message": "PDF processed successfully! You can now ask questions."
        })

    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500


@app.route("/ask", methods=["POST"])
def ask():
    try:
        if not pdf_ready["status"]:
            return jsonify({
                "success": False,
                "error": "Please upload a PDF first!"
            }), 400

        data = request.json
        question = data.get("question", "").strip()

        if question == "":
            return jsonify({"success": False, "error": "Question cannot be empty"}), 400

        answer = ask_pdf(question)

        return jsonify({
            "success": True,
            "question": question,
            "answer": answer
        })

    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500


@app.route("/status", methods=["GET"])
def status():
    return jsonify(pdf_ready)


if __name__ == "__main__":
    print("=" * 45)
    print("PDF RAG Chatbot API starting...")
    print("Visit: http://localhost:5000")
    print("=" * 45)
    app.run(debug=True, port=5000)