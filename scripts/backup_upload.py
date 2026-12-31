#!/usr/bin/env python3
"""Urcă arhiva bazei în repo-ul privat, ca fișier atașat (Releases), și scrie starea pentru AlohaAdmin.

  backup_upload.py upload ARHIVA CATE_RAMAN     urcă, compară mărimea, apoi șterge ce e mai vechi
  backup_upload.py state FISIER ok|local|error ...
Folosit de backup-db.sh. Tokenul se citește din fișier și nu apare niciodată în mesaje.
"""
import json
import os
import re
import sys
import tempfile
import urllib.error
import urllib.request
from datetime import datetime, timezone

REPO = os.environ.get("BACKUP_REPO", "soareluna2025/scannerv2-backups")
API = os.environ.get("BACKUP_API", "https://api.github.com")
UPLOADS = os.environ.get("BACKUP_UPLOADS", "https://uploads.github.com")
TAG = "copii-baza"
OURS = re.compile(r"^alohascan-\d{4}-\d{2}-\d{2}-\d{4}\.dump$")


class Refused(Exception):
    pass


def token():
    try:
        with open(os.environ.get("BACKUP_TOKEN_FILE", "/root/.github_backup_token"), encoding="utf-8") as handle:
            value = handle.read().strip()
    except OSError:
        value = ""
    if not value:
        raise Refused("tokenul GitHub lipsește de pe server")
    return value


def call(method, url, body=None, size=None, timeout=60):
    headers = {"Authorization": "Bearer " + token(), "Accept": "application/vnd.github+json", "User-Agent": "alohascan-backup"}
    if size is not None:
        headers.update({"Content-Type": "application/octet-stream", "Content-Length": str(size)})
    elif body is not None:
        body = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=body, method=method, headers=headers), timeout=timeout) as answer:
            data = answer.read()
            return json.loads(data) if data else None
    except urllib.error.HTTPError as error:
        if error.code == 404 and method == "GET":
            return None
        why = {401: "tokenul GitHub nu mai e valabil", 403: "tokenul GitHub nu are voie să scrie", 404: "repo-ul nu se vede cu tokenul de pe server"}
        raise Refused(why.get(error.code, f"GitHub a răspuns {error.code}")) from None
    except (OSError, ValueError) as error:
        raise Refused(f"GitHub nu răspunde ({type(error).__name__})") from None


def release():
    found = call("GET", f"{API}/repos/{REPO}/releases/tags/{TAG}")
    return found or call("POST", f"{API}/repos/{REPO}/releases", {
        "tag_name": TAG, "name": "Copiile bazei AlohaScan",
        "body": "Ultimele nopți. Fiecare fișier e baza întreagă (pg_restore). Scris de scripts/backup-db.sh."})


def upload(path, keep):
    name, size = os.path.basename(path), os.path.getsize(path)
    if size >= 2 * 1024 ** 3:
        raise Refused("arhiva a trecut de 2 GB, limita GitHub")
    base = release()
    with open(path, "rb") as handle:
        asset = call("POST", f"{UPLOADS}/repos/{REPO}/releases/{base['id']}/assets?name={name}", handle, size, 1800)
    if asset.get("state") != "uploaded" or asset.get("size") != size:
        raise Refused("GitHub are alt fișier decât cel trimis")
    # Abia după ce copia nouă e sus se șterg cele vechi; o ștergere nereușită se reia mâine.
    listed = call("GET", f"{API}/repos/{REPO}/releases/{base['id']}/assets?per_page=100") or []
    old = sorted((item for item in listed if OURS.match(item["name"])), key=lambda item: item["name"], reverse=True)[max(1, keep):]
    for item in old:
        try:
            call("DELETE", f"{API}/repos/{REPO}/releases/assets/{item['id']}")
        except Refused as error:
            print(f"WARN: {item['name']} nu s-a șters: {error}.", end=" ")
    print(f"Pe GitHub: {name}, {size / 1e6:.0f} MB")


def write_state(path, kind, *rest):
    try:
        with open(path, encoding="utf-8") as handle:
            state = json.load(handle)
        state = state if isinstance(state, dict) else {}
    except (OSError, ValueError):
        state = {}
    now = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    state.update(tried_at=now, error=None)
    if kind == "error":
        state["error"] = rest[0]
    else:
        state.update(local_at=now, file=rest[0], bytes=int(rest[1]), tables=int(rest[2]))
        if kind == "ok":
            state["generated_at"] = now
        else:
            state["error"] = rest[3]
    folder = os.path.dirname(os.path.abspath(path))
    handle, temporary = tempfile.mkstemp(dir=folder)
    with os.fdopen(handle, "w", encoding="utf-8") as output:
        json.dump(state, output, ensure_ascii=False)
    os.replace(temporary, path)


if __name__ == "__main__":
    try:
        if sys.argv[1] == "upload":
            upload(sys.argv[2], int(sys.argv[3]))
        else:
            write_state(*sys.argv[2:])
    except Refused as problem:
        sys.exit(str(problem))
