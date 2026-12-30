"""Project-scoped history. Display labels never replace the original model input."""
import json

SCHEMA = """
CREATE TABLE IF NOT EXISTS nx_library(
 job TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0,
 favorite INTEGER NOT NULL DEFAULT 0, messages TEXT NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS nx_summary(job TEXT PRIMARY KEY, chat TEXT NOT NULL);
"""


def remove_jobs(db, keys):
    """Delete related rows in the caller's transaction. Backups reject all triggers."""
    for table in ("nx_commands", "nx_events", "nx_notifications", "nx_floor", "nx_library", "nx_deliveries"):
        db.executemany("DELETE FROM " + table + " WHERE job=?", keys)
    db.executemany("DELETE FROM nx_summary WHERE job=? OR chat=?", [(k,k) for (k,) in keys])
    db.executemany("DELETE FROM nx_jobs WHERE id=?", keys)


def _metadata(row):
    return dict(title=row["title"] or "", pinned=bool(row["pinned"]), favorite=bool(row["favorite"]),
                messages=json.loads(row["messages"] or "[]"))


def details(db, key):
    row = db.execute("SELECT * FROM nx_library WHERE job=?", (key,)).fetchone()
    meta = _metadata(row) if row else dict(title="", pinned=False, favorite=False, messages=[])
    summary = db.execute("SELECT chat FROM nx_summary WHERE job=?", (key,)).fetchone()
    if summary:
        meta["summary"] = summary[0]
    return meta


def _check(test, msg="历史记录参数无效"):
    if not test:
        raise ValueError(msg)


def _models(spec, state, kind):
    if kind == "debate" and spec.get("anonymous") is not False:
        return []
    mids = {}
    for part in [spec, state, *spec.get("nodes", [])]:
        if not isinstance(part, dict):
            continue
        ids = [part.get("model"), part.get("reviewer")]
        for key in ("members", "models"):
            if isinstance(part.get(key), list):
                ids.extend(part[key])
        ids.extend(s.get("model") for s in part.get("seats", []) if isinstance(s, dict))
        mids.update(dict.fromkeys(mid for mid in ids if isinstance(mid, str) and mid))
    return list(mids)


def _names(db):
    return dict(db.execute("""SELECT id,coalesce(nullif(name,''),model) FROM ai_models
                              UNION ALL SELECT id,name FROM nx_removed_models"""))


def _list(db, project, query, favorites):
    from .transcript import transcript

    _check(isinstance(query, str) and len(query) <= 256 and type(favorites) is bool)
    term = query.strip().casefold()
    names = _names(db)
    # Avoid copying long transcripts and results into the sort for ordinary list views.
    for row in db.execute("""SELECT j.id,j.kind,j.project,j.created,j.updated,j.status,j.question,j.spec,
                 CASE WHEN ? OR j.kind='debate' OR l.messages!='[]' THEN j.state END AS state,
                 CASE WHEN ? THEN j.result END AS result,
                 CASE WHEN j.status='completed' AND j.kind='meeting' AND
                     EXISTS(SELECT 1 FROM nx_deliveries d WHERE d.job=j.id)
                      THEN json_extract(j.result,'$.delivery') END AS delivery,
                 l.title,l.pinned,l.favorite,l.messages FROM nx_jobs j
                 LEFT JOIN nx_library l ON j.id=l.job
                 WHERE j.project=? AND (?=0 OR l.favorite=1 OR l.messages!='[]')
                 ORDER BY coalesce(l.pinned,0) DESC,j.updated DESC,j.rowid DESC""", (bool(term), bool(term), project, favorites)):
        meta = _metadata(row)
        item = {k: row[k] for k in ("id", "kind", "project", "created", "updated", "status")}
        question = row["question"]
        spec = json.loads(row["spec"])
        state = json.loads(row["state"]) if term or meta["messages"] or row["kind"] == "debate" else {}
        mode = spec.get("mode") if item["kind"] == "meeting" else spec.get("use_mode")
        formats = []
        if row["delivery"]:
            delivery = json.loads(row["delivery"])
            formats = [entry["fmt"] for entry in delivery.get("items", [delivery]) if entry.get("ready")]
            if formats:
                item.update(formats=formats, bundle=delivery.get("fmt") == "bundle",
                            partial=not delivery.get("ready"))
        if term:
            # Search the same visible output used by export, never prompts or private settings.
            task = dict(item, question=question, spec=spec, state=state, result=json.loads(row["result"]))
            try:
                sections = transcript(task, names)[1]
            except ValueError:
                sections = []
            match = next((x["body"] for x in sections if term in x["body"].casefold()), "")
            aliases = {'docx':'word', 'xlsx':'excel', 'pptx':'powerpoint ppt', 'text':'txt', 'code':'python zip'}
            extensions = ' '.join(k+' '+aliases.get(k,'') for k in formats)
            if (not match and term not in question.casefold() and term not in meta["title"].casefold()
                    and (not formats or not term.lstrip('.') or term.lstrip('.') not in extensions)):
                continue
            if match and match != question:
                start = max(0, match.casefold().find(term) - 40)
                item["match"] = match[start:start+180]
        saved = []
        for i in meta["messages"]:
            if i < len(state.get("history", [])):
                msg = state["history"][i]
                saved.append(dict(index=i, text=msg["text"][:160], seat=msg.get("seat", "")))
        yield dict(item, library=meta, mode=mode, models=_models(spec, state, item["kind"]),
                   question=question[:200], saved=saved)


def _mark(s, db, b):
    key = b.get("id")
    _check(isinstance(key, str))
    task = s.task(key, db=db)
    _check(task["project"] == b["project"], "请切换到任务所在的项目。")
    meta = details(db, key)
    field, value = b.get("field"), b.get("value")
    if field == "title":
        _check(isinstance(value, str) and 0 < len(value.strip()) <= 120, "标题限 1 至 120 字")
        meta[field] = value.strip()
    elif field in ("favorite", "pinned"):
        _check(type(value) is bool)
        meta[field] = value
    elif field == "message":
        index = b.get("index")
        history = task["state"].get("history", [])
        _check(task["kind"] in ("chat", "meeting") and type(index) is int and 0 <= index < len(history)
               and type(value) is bool and bool(history[index].get("text")), "请选择已保存的消息")
        indices = set(meta["messages"])
        (indices.add if value else indices.discard)(index)
        meta["messages"] = sorted(indices)
    elif field == "summary":
        _check(isinstance(value, str) and task["kind"] == "meeting" and task["status"] == "completed")
        chat = s.task(value, db=db)
        _check(chat["project"] == task["project"] and chat["kind"] == "chat")
        db.execute("INSERT OR REPLACE INTO nx_summary(job,chat) VALUES(?,?)", (key, value))
        meta["summary"] = value
    else:
        raise ValueError("历史记录参数无效")
    db.execute("INSERT OR REPLACE INTO nx_library(job,title,pinned,favorite,messages) VALUES(?,?,?,?,?)",
               (key, meta["title"], meta["pinned"], meta["favorite"], json.dumps(meta["messages"])))
    return meta


def _batch(s, db, b, deleting):
    from .runtime import now
    from .transcript import transcript

    ids = b.get("ids")
    _check(isinstance(ids, list) and 1 <= len(ids) <= 100
           and all(isinstance(key, str) for key in ids) and len(set(ids)) == len(ids))
    if deleting:
        _check(b.get("confirmed") is True, "请确认删除所选记录")
    names = _names(db)
    docs = []
    for key in ids:
        task = s.task(key, db=db)
        _check(task["project"] == b["project"], "请切换到任务所在的项目。")
        if deleting:
            _check(key not in s.running and task["status"] in ("completed", "failed", "cancelled"),
                   "请先结束所选任务。")
        else:
            _check(task["status"] == "completed", "请等任务完成后再导出全文。")
            title, sections = transcript(task, names)
            docs.append(dict(title=details(db, key)["title"] or title, created=task["created"], sections=sections))
    if not deleting:
        return docs
    # Validate every dependency before deleting any row, including across projects.
    for job, dependency in db.execute("SELECT id,json_extract(spec,'$.depends') FROM nx_jobs"):
        _check(job in ids or dependency not in ids, "其他任务依赖所选记录，请先处理依赖任务。")
    keys = [(key,) for key in ids]
    remove_jobs(db, keys)
    db.executemany("INSERT INTO nx_audit(stamp,action,ref) VALUES(?,?,?)",
                   [(now(), "删除记录", key) for key in ids])
    return True


def dispatch(s, op, b):
    _check(isinstance(b, dict) and isinstance(b.get("project"), str))
    project = b["project"]
    s.project(project)
    if op in ("library-list", "library-export"):
        with s.db() as db:
            db.execute("BEGIN")
            if op == "library-list":
                return list(_list(db, project, b.get("query", ""), b.get("favorites", False)))
            return _batch(s, db, b, False)
    with s.lock, s.db() as db:
        db.execute("BEGIN IMMEDIATE")
        if op == "library-mark":
            return _mark(s, db, b)
        if op == "library-delete":
            return _batch(s, db, b, True)
        raise ValueError("不支持的操作")

