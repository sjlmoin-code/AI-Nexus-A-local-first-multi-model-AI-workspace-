"""Switch database format using validated copies. Never open a cipher file as plain SQLite."""
from contextlib import closing
import os, secrets, sqlite3, tempfile, re
from pathlib import Path


def encrypted(path):
    if not path.exists() or not path.stat().st_size:
        return False
    with path.open("rb") as f:
        return f.read(16) != b"SQLite format 3\x00"


def key(root, create=False):
    from .providers import _dpapi
    file = root / "database.dpapi"
    if create and not file.exists():
        with file.open("xb") as f:
            f.write(_dpapi(secrets.token_bytes(32), True))
    if not file.exists():
        raise ValueError("找不到本机数据库密钥，请用原 Windows 账户及原密钥文件恢复")
    return "x'" + _dpapi(file.read_bytes(), False).hex() + "'"


def connect(path, *, rows=False, readonly=False, password=None, cipher=False):
    path = Path(path).resolve()
    if password is None:
        password = key(path.parent) if encrypted(path) else ""
    driver = sqlite3
    if password or cipher:
        import sqlcipher3 as driver
    uri = path.as_uri() + ("?mode=ro" if readonly else "?mode=rwc")
    db = driver.connect(uri, uri=True, timeout=15)
    try:
        if password:
            if re.fullmatch(r"x'[a-f0-9]{64}'",password):
                db.execute('PRAGMA key="' + password + '"')
            else:
                db.set_key(password.encode())
        db.execute("PRAGMA temp_store=MEMORY")
        db.execute("PRAGMA trusted_schema=OFF")
        if rows:
            db.row_factory = driver.Row
        return db
    except Exception:
        db.close()
        raise


def verify(db):
    if db.execute("pragma quick_check").fetchall() != [("ok",)] or db.execute(
            "SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").fetchone():
        raise ValueError("数据库校验未通过")
    if db.execute("SELECT max(version) FROM nx_meta").fetchone() != (1,):
        raise ValueError("不支持的数据库版本")
    for table in ("nx_records","nx_commands","nx_jobs","nx_audit","ai_calls","ai_models","ai_budget"):
        db.execute("SELECT * FROM "+table+" LIMIT 0")


def copy_as(src, dest, password, source_key=None, portable=False):
    """Use SQLCipher export for changes of format, including plaintext to encrypted."""
    dest = Path(dest)
    with connect_closing(src, source_key) as db:
        verify(db)
        db.execute("ATTACH DATABASE ? AS target KEY ?", (str(dest), password))
        db.execute("SELECT sqlcipher_export('target')").fetchall()
        db.execute("DETACH DATABASE target")
    with closing(connect(dest,password=password,cipher=True)) as check:
        verify(check)
        if portable:
            check.execute("PRAGMA secure_delete=ON")
            with check:
                check.execute("UPDATE ai_models SET secret=NULL, verified=0")
                if any(r[1]=='connection_failed' for r in check.execute('PRAGMA table_info(ai_models)')):
                    check.execute("UPDATE ai_models SET connection_failed=0")
                if check.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='nx_drafts'").fetchone():
                    check.execute("DELETE FROM nx_drafts")
                    check.execute("UPDATE nx_draft_settings SET epoch=lower(hex(randomblob(16)))")
                check.execute("UPDATE ai_budget SET monthly_limit=0")
                check.execute("UPDATE nx_jobs SET status='paused' WHERE status IN ('queued','running')")
                check.execute("UPDATE nx_records SET body=json_set(body,'$.enabled',json('false')) WHERE kind='schedule'")
                check.execute("UPDATE nx_records SET body=json_set(body,'$.read',json('false'),'$.write',json('false'),'$.execute',json('false'),'$.models',json('[]')) WHERE kind='project'")
            check.execute("VACUUM")
            verify(check)


def connect_closing(src, password):
    return closing(connect(src, password=password, cipher=True))


def replace(path, password, source=None, source_key=None,portable=False):
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        stage=Path(tmp)/"new.sqlite3"
        copy_as(source or path,stage,password,source_key,portable)
        with closing(connect(path)) as old:
            if old.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()[0]:
                raise ValueError("数据库正忙，请稍后重试")
            if old.execute("pragma journal_mode=delete").fetchone()[0]!='delete':
                raise ValueError("请先关闭其他数据库连接")
        os.replace(stage,path)
    with closing(connect(path)) as db:
        db.execute("PRAGMA journal_mode=WAL")
