import os
import chromadb
import requests
from pypdf import PdfReader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from dotenv import load_dotenv

load_dotenv()
GROQ_API_KEY = os.getenv("GROQ_API_KEY")

# Persistent storage — survives between runs, saved to disk in ./chroma_db
client = chromadb.PersistentClient(path="./chroma_db")


def process_pdf(pdf_path, collection_name="pdf_data"):
    """Extract text, chunk it, and store in ChromaDB"""

    # Step 1: Extract text
    reader = PdfReader(pdf_path)
    full_text = ""
    for page in reader.pages:
        full_text += page.extract_text() + "\n"

    # Step 2: Chunk it
    splitter = RecursiveCharacterTextSplitter(chunk_size=500, chunk_overlap=50)
    chunks = splitter.split_text(full_text)

    # Step 3: Store in ChromaDB (delete old collection first to avoid duplicates)
    try:
        client.delete_collection(name=collection_name)
    except Exception:
        pass

    collection = client.create_collection(name=collection_name)
    for i, chunk in enumerate(chunks):
        collection.add(documents=[chunk], ids=[f"chunk_{i}"])

    return len(chunks)


def retrieve_context(question, collection_name="pdf_data", n_results=3):
    collection = client.get_or_create_collection(name=collection_name)
    results = collection.query(query_texts=[question], n_results=n_results)
    context = "\n".join(results["documents"][0])
    return context


def ask_pdf(question, collection_name="pdf_data"):
    context = retrieve_context(question, collection_name)

    prompt = f"""<context>
{context}
</context>

<question>
{question}
</question>

<instructions>
Answer using ONLY the context above.
If the context doesn't contain the answer, say "This isn't covered in the document."
</instructions>
"""

    response = requests.post(
        url="https://api.groq.com/openai/v1/chat/completions",
        headers={
            "Authorization": "Bearer {}".format(GROQ_API_KEY),
            "Content-Type": "application/json"
        },
        json={
            "model": "llama-3.1-8b-instant",
            "messages": [{"role": "user", "content": prompt}]
        }
    )

    data = response.json()
    return data["choices"][0]["message"]["content"]