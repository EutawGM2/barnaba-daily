"""Small Cloudflare API helpers shared by the robot jobs: D1 (the database) and KV (the cache)."""
from __future__ import annotations

import json
import os
import sys
import time

import requests

DB_NAME = "barnaba-daily"
KV_TITLE = "barnaba-daily-cache"
API = "https://api.cloudflare.com/client/v4/accounts"


def _auth() -> tuple[str, dict]:
    account = os.environ["CLOUDFLARE_ACCOUNT_ID"].strip()
    return account, {"Authorization": f"Bearer {os.environ['CLOUDFLARE_API_TOKEN'].strip()}"}


class D1:
    def __init__(self):
        self.account, self.headers = _auth()
        self.base = f"{API}/{self.account}/d1/database"
        self.id = os.environ.get("D1_DATABASE_ID") or self._find()

    def _find(self) -> str:
        r = requests.get(self.base, headers=self.headers, params={"name": DB_NAME}, timeout=30)
        r.raise_for_status()
        for db in r.json().get("result", []):
            if db.get("name") == DB_NAME:
                return db["uuid"]
        sys.exit(f"D1 database '{DB_NAME}' not found. Run the Deploy workflow first; it creates the database.")

    def query(self, sql: str, params: list | None = None) -> list[dict]:
        for attempt in range(3):
            r = requests.post(f"{self.base}/{self.id}/query", headers=self.headers,
                              json={"sql": sql, "params": params or []}, timeout=60)
            if r.status_code < 500:
                break
            time.sleep(2 * (attempt + 1))
        data = r.json()
        if not data.get("success"):
            raise RuntimeError(f"D1 error: {data.get('errors')}")
        return data["result"][0].get("results", [])


class KV:
    def __init__(self):
        self.account, self.headers = _auth()
        self.base = f"{API}/{self.account}/storage/kv/namespaces"
        self.id = os.environ.get("KV_NAMESPACE_ID") or self._find()

    def _find(self) -> str:
        page = 1
        while True:
            r = requests.get(self.base, headers=self.headers, params={"per_page": 100, "page": page}, timeout=30)
            r.raise_for_status()
            items = r.json().get("result", [])
            for ns in items:
                if ns.get("title") == KV_TITLE:
                    return ns["id"]
            if len(items) < 100:
                break
            page += 1
        sys.exit(f"KV namespace '{KV_TITLE}' not found. Run the Deploy workflow first; it creates it.")

    def get(self, key: str):
        r = requests.get(f"{self.base}/{self.id}/values/{key}", headers=self.headers, timeout=30)
        if r.status_code == 404:
            return None
        r.raise_for_status()
        return r.json()

    def put(self, key: str, value, ttl: int | None = None) -> None:
        params = {"expiration_ttl": ttl} if ttl else None
        r = requests.put(f"{self.base}/{self.id}/values/{key}", headers=self.headers, params=params,
                         data=json.dumps(value, ensure_ascii=False).encode(), timeout=30)
        r.raise_for_status()
