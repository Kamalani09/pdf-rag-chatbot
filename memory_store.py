"""Small session-local passage store for BM25. No vector index or model needed."""


class Passages:
    def __init__(self):
        self.rows = []

    def add(self, documents, metadatas, ids):
        self.rows.extend(zip(documents, metadatas, strict=True))

    def get(self, where=None, limit=None, offset=0):
        rows = self.rows
        if where:
            rows = [row for row in rows if row[1]["page"] == where["page"]]
        rows = rows[offset:][:limit]
        return {"documents": [row[0] for row in rows],
                "metadatas": [row[1] for row in rows]}

    def count(self):
        return len(self.rows)


class MemoryStore:
    def __init__(self):
        self.collections = {}

    def create_collection(self, name):
        self.collections[name] = Passages()
        return self.collections[name]

    def get_collection(self, name):
        return self.collections[name]

    def delete_collection(self, name):
        del self.collections[name]

    def count_collections(self):
        return len(self.collections)
