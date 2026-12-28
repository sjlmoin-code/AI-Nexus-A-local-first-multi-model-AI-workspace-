"""A read-only catalog with no connection to the user's project or job database."""
from contextlib import closing
from functools import lru_cache
from pathlib import Path
import sqlite3

FILE = Path(__file__).with_name("prompts.db")
MODES = ("chat", "work", "duel")


@lru_cache(maxsize=1)
def examples():
    data = {}
    try:
        with closing(sqlite3.connect(FILE.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
            for language, mode, text in db.execute("SELECT language, mode, text FROM examples ORDER BY id"):
                data.setdefault(language, {}).setdefault(mode, []).append(text)
    except sqlite3.Error:
        # Keep the rest of the workbench usable if the bundled library is missing.
        return {}
    return data
