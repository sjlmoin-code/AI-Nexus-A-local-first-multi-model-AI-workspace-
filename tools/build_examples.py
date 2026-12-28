"""Compile the reviewed public example list into a separate offline SQLite catalog."""
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
import ctypes
import json
import sqlite3

ROOT = Path(__file__).resolve().parents[1]
NEXUS = ROOT / 'nexus'
MODES = ('chat', 'work', 'duel')
TRANSLATIONS = ('en', 'es', 'ja', 'ko', 'fr', 'de')
LANGUAGES = ('zh-CN', 'zh-TW', *TRANSLATIONS)


def traditional(text):
    # Windows NLS character conversion. Both variants ship in the finished catalog.
    convert = ctypes.windll.kernel32.LCMapStringEx
    n = convert("zh-CN", 0x04000000, text, -1, None, 0, None, None, 0)
    if not n:
        raise ctypes.WinError()
    target = ctypes.create_unicode_buffer(n)
    if not convert("zh-CN", 0x04000000, text, -1, target, n, None, None, 0):
        raise ctypes.WinError()
    return target.value.replace('軟件','軟體').replace('數據庫','資料庫').replace('互聯網','網際網路')


def build():
    catalog = json.loads((NEXUS / "examples.json").read_text("utf8"))
    extras = json.loads((NEXUS / "examples-extra.json").read_text("utf8"))
    localized = json.loads((NEXUS / "examples-translations.json").read_text("utf8"))
    originals = [source for mode in MODES for source in catalog[mode]]
    if len(originals) != len(localized) or set(originals) != localized.keys():
        raise ValueError("Missing or outdated Chinese source in translations")
    if any(set(row) != set(TRANSLATIONS) for row in localized.values()):
        raise ValueError("Each source needs one translation in each of six languages")
    sources = catalog['sources'] + [item['source'] for item in extras]
    with TemporaryDirectory(dir=ROOT) as temp:
        path = Path(temp) / 'prompts.db'
        with closing(sqlite3.connect(path)) as db, db:
            db.executescript("""
                CREATE TABLE sources(title TEXT NOT NULL,url TEXT PRIMARY KEY);
                CREATE TABLE examples(id INTEGER PRIMARY KEY,language TEXT NOT NULL,
                   mode TEXT NOT NULL CHECK(mode IN ('chat','work','duel')),
                   text TEXT NOT NULL CHECK(length(trim(text)) BETWEEN 6 AND 220),
                   UNIQUE(language,text));
                CREATE INDEX by_mode ON examples(language,mode);
            """)
            db.executemany("INSERT OR IGNORE INTO sources VALUES(?,?)",
                           [(s['title'], s['url']) for s in sources])
            for index, mode in enumerate(MODES):
                # Join by source text so an edited or reordered list cannot silently
                # attach a translation to the wrong prompt.
                rows = [{'zh-CN': source, 'zh-TW': traditional(source), **localized[source]}
                        for source in catalog[mode]]
                rows.extend({lang: values[index] for lang, values in group['prompts'].items()}
                            for group in extras)
                for row in rows:
                    if row.keys() != set(LANGUAGES):
                        raise ValueError(f"Missing language for {row.get('zh-CN')}")
                    db.executemany('INSERT INTO examples(language,mode,text) VALUES (?,?,?)',
                                   [(lang, mode, row[lang].strip()) for lang in LANGUAGES])
            counts = db.execute('SELECT language,mode,count(*) FROM examples GROUP BY language,mode').fetchall()
            if len(counts) != len(LANGUAGES)*len(MODES) or any(n != 123 for _, _, n in counts):
                raise ValueError("Expected exactly 123 examples per language and mode")
            print(counts)
        path.replace(NEXUS / 'prompts.db')


if __name__=='__main__':
    build()
