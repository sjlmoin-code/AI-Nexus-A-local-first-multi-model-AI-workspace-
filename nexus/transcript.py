"""Build portable transcripts from saved, displayable replies, never from events or prompts."""
import re

from .debate import BRANDS, PUBLIC_STEPS, USER_ACTIONS


_TITLES = {
    "chat": "单聊记录", "meeting": "会议记录", "debate": "讨论记录",
    "agent": "Agent 任务", "workflow": "工作流记录", "engineering": "工程任务",
    "rollback": "回滚结果", "search": "检索结果", "probe": "连接测试",
}
_MEETINGS = {"chat": "Chat 会议记录", "work": "Work 会议记录", "duel": "辩论记录"}
_STAGES = {"chat": "Chat", "duel": "辩论", "assignment": "分工建议", "work": "工作成果",
           "user": "公开补充", "independent": "独立分析", "public": "公开意见", "cross": "交叉质疑"}
_SIDES = {"pro": "正方", "con": "反方"}


def _label(*parts):
    return " · ".join(" ".join(p.split()) for p in parts if isinstance(p, str) and p.strip())


def _name(names, mid):
    return names.get(mid) or "AI"


def _chat(spec, state, names, single):
    history = state.get("history", [])
    if single is not None:
        if (type(single) is not int or not 0 <= single < len(history)
                or history[single].get("role") != "assistant"):
            raise ValueError("请选择一条已完成的 AI 回答")
        history = [history[single]]
    name = _name(names, spec.get("model") or state.get("model"))
    for row in history:
        if row.get("role") in ("user", "assistant"):
            yield _label("我" if row["role"] == "user" else name, row.get("stamp")), row.get("text")


def _meeting(state, names, node=""):
    """Use every stored turn, including interjections and the full text of long duels."""
    seats = {s["id"]: s.get("model") for s in state.get("seats", [])}
    emitted = set()
    approved = state.get("assignments", {}) if state.get("approved") else {}

    def approved_rows():
        for seat, body in approved.items():
            yield _label("确认分工", seat, _name(names, seats.get(seat))), body

    for row in state.get("history", []):
        stage, seat = row.get("stage"), row.get("seat")
        if stage not in ("user", "chat", "duel", "assignment", "work"):
            continue
        # The operator may have rewritten a proposed assignment before approving it.
        if stage == "work" and approved:
            yield from approved_rows()
            approved = {}
        author = "我" if stage == "user" else _label(seat, _name(names, row.get("model") or seats.get(seat)))
        caption = "插话" if row.get("interrupted") else _STAGES[stage]
        side, turn = "", ""
        body = row.get("text", "")
        if stage == "duel":
            side = _SIDES.get(row.get("side"), "")
            new_side = _SIDES.get(row.get("new_side"), "")
            if side and new_side and new_side != side:
                side += " → " + new_side
            if row.get("round"):
                turn = f"第 {row['round']} 回合"
            body = re.sub(r"(?:\r?\n)?\[\[SIDE:(?:pro|con)\]\]\Z", "", body, flags=re.I)
        yield _label(node, author, caption, turn, side, "限本组" if row.get("private") else "",
                     row.get("stamp")), body
        if stage == "work":
            emitted.add(seat)
    yield from approved_rows()
    for seat, body in state.get("outputs", {}).items():
        if seat not in emitted:
            yield _label("工作成果", seat, _name(names, seats.get(seat))), body
    yield _label(node, "结果"), state.get("reason")


def _legacy(spec, state, names, question):
    # The legacy report repeats private arguments, the operator's original position
    # and material names. Rebuild from public turns, even after an identity reveal.
    anonymous = spec.get("anonymous") is not False
    history = state.get("history", [])
    hidden = {spec.get(k) for k in ("position", "reasons") if spec.get(k)}
    if anonymous:
        hidden.update(BRANDS)
        for row in [*spec.get("seats", []), *state.get("seats", []), *history]:
            mid = row.get("model")
            if mid:
                hidden.add(mid)
                if names.get(mid):
                    hidden.add(names[mid])
    pattern = re.compile("|".join(map(re.escape, sorted(hidden, key=len, reverse=True))), re.I) if hidden else None

    def visible(body):
        return pattern.sub("〔已隐藏〕", body) if body and pattern else body

    yield "议题", visible(question)
    for row in history:
        stage = row.get("stage")
        # Personal acceptance and final decisions were stored as user rows too,
        # but only intervention actions were shared with the other seats.
        public_user = stage == "user" and row.get("action") in USER_ACTIONS
        if row.get("private") or not (public_user or stage in PUBLIC_STEPS):
            continue
        author = "我"
        if stage != "user":
            author = "席位 " + row["seat"]
            if not anonymous:
                author = _label(author, _name(names, row.get("model")))
        yield _label(author, _STAGES[stage], f"第 {row['round']} 轮" if row.get("round") else "",
                     row.get("at")), visible(row.get("text"))


def _workflow(spec, state, result, names):
    nodes = {n["id"]: n for n in spec.get("nodes", [])}
    defaults = spec.get("models") or []
    # In checkpoint order, export the source replies once. Pass-through output
    # and confirmation nodes can mix their text with role prompts or test logs.
    for key, checkpoint in state.get("nodes", {}).items():
        node = nodes.get(key, {})
        kind, output = node.get("type"), checkpoint.get("output")
        duel = state.get("duels", {}).get(key)
        panel = state.get("panels", {}).get(key)
        if duel and duel.get("history"):
            yield from _meeting(duel, names, key)
        elif panel:
            mids = node.get("models") or defaults
            for stage, label in (("initial", "独立分析"), ("review", "交叉质疑")):
                for i, mid in enumerate(mids, 1):
                    seat = f"{key}-{i}"
                    yield _label(seat, label, _name(names, mid)), panel.get(stage, {}).get(seat)
        elif kind in ("model", "summary"):
            mid = node.get("model") or (defaults[0] if defaults else None)
            yield _label(key, _name(names, mid)), output
        elif kind in ("parallel", "debate", "search"):
            yield _label(key, "节点输出"), output
    if not state.get("nodes"):
        yield "结果", result.get("summary")


def _other(kind, spec, state, result, names):
    if kind == "search":
        for item in result.get("items", []):
            body = "\n\n".join(item[k] for k in ("text", "url", "source", "retrieved", "match",
                                                  "conditions", "deadline") if item.get(k))
            yield item.get("title") or "检索结果", body
    elif kind == "engineering":
        for field, caption in (("analyses", "独立调查"), ("challenges", "交叉质疑"), ("reviews", "审查意见")):
            for label, body in state.get(field, {}).items():
                seat, _, mid = label.partition("·")
                yield _label(caption, seat, names.get(mid)), body
        yield "结果", result.get("summary") or state.get("changes")
    elif kind == "probe":
        yield _name(names, spec.get("model")), result.get("summary")
    elif kind == "rollback":
        yield "结果", result.get("summary")


def transcript(task, names, *, single=None) -> tuple[str, list[dict]]:
    """Return a title and ordered sections from one Service.task snapshot.

    Only visible text and display labels cross this boundary. The caller controls
    when a task is exportable. No write, model request or file access occurs.
    """
    kind = task.get("kind")
    if kind not in _TITLES or (single is not None and kind != "chat"):
        raise ValueError("不支持此导出类型")
    spec, state, result = task.get("spec", {}), task.get("state", {}), task.get("result", {})
    question = task.get("question") or spec.get("question")
    title = _TITLES[kind]
    rows = []
    if kind == "chat":
        if single is not None:
            title = "单条回答"
        rows.extend(_chat(spec, state, names, single))
    elif kind == "debate":
        rows.extend(_legacy(spec, state, names, question))
    else:
        rows.append(("议题" if kind == "meeting" else "任务", question))
        if kind == "meeting":
            title = _MEETINGS.get(spec.get("mode") or state.get("mode"), title)
            rows.extend(_meeting(state, names))
            if not state.get("reason"):
                rows.append(("结果", result.get("summary")))
        elif kind in ("agent", "workflow"):
            rows.extend(_workflow(spec, state, result, names))
        else:
            rows.extend(_other(kind, spec, state, result, names))
    sections = [{"heading": heading, "body": body}
                for heading, body in rows if isinstance(body, str) and body.strip()]
    if not sections:
        raise ValueError("暂无可导出的内容")
    return title, sections
