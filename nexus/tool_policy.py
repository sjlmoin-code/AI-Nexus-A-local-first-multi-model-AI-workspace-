"""Server-owned model capabilities. An assignment never grants a tool."""
import json

DELIVERY = ("text", "docx", "pdf", "xlsx", "pptx", "code", "mp4", "stl")
DEFAULTS = {key:"allow" for key in (*DELIVERY, "materials", "source")}
DEFAULTS.update(search="off", tests="ask", write="ask")
PRIORITIES = (*DELIVERY, "search")


def normalize(raw):
    if not isinstance(raw,dict) or set(raw)-{"tools","preferred"}:
        raise ValueError("工具设置无效")
    tools,preferred=raw.get("tools",{}),raw.get("preferred",[])
    if (not isinstance(tools,dict) or set(tools)-set(DEFAULTS)
            or any(v not in ("off","allow","ask") for v in tools.values())
            or any(tools.get(k)=="allow" for k in ("tests","write"))):
        raise ValueError("工具权限无效")
    modes=DEFAULTS | tools
    if not isinstance(preferred,list) or any(k not in PRIORITIES or modes[k]=="off" for k in preferred):
        raise ValueError("优先分配的工具必须已启用")
    return {"tools":modes,"preferred":sorted(set(preferred))}


def decode(value):
    return normalize(json.loads(value) if value is not None else {})


def distribute(formats, candidates, seats):
    """Match scarce tools first. Relocate an earlier job if that frees another seat."""
    owners = {}
    assigned = {s["id"]: [] for s in seats}
    models = {s["id"]: s["model"] for s in seats}

    def place(fmt, seen):
        busy = {models[sid] for sid in owners.values()}
        options = sorted(candidates[fmt], key=lambda sid: (bool(assigned[sid]), models[sid] in busy))
        for sid in options:
            if sid in seen:
                continue
            seen.add(sid)
            if not assigned[sid] or place(assigned[sid][0], seen):
                assigned[sid] = [fmt]
                owners[fmt] = sid
                return True
        return False

    ordered = sorted(formats, key=lambda key: len(candidates[key]))
    for fmt in ordered:
        if not candidates[fmt]:
            raise ValueError("没有模型获准交付此类型，请更换参与者或调整工具权限。" + " (" + fmt.upper() + ")")
        place(fmt, set())
    for fmt in ordered:
        if fmt not in owners:
            sid = min(candidates[fmt], key=lambda k: len(assigned[k]))
            assigned[sid].append(fmt)
            owners[fmt] = sid
    return owners


def tasks(route):
    return route.get("tasks", [route["task"]] if route["task"] else [])


def output_key(sid, fmt, route):
    return sid + "." + fmt if "tasks" in route else sid


def plan(spec, profiles):
    """Only exposures relevant to this job enter the durable approval scope."""
    seats=spec["seats"]
    policies={s["id"]:normalize(profiles[s["model"]].get("permissions",{})) for s in seats}
    def rule(sid,tool):
        return policies[sid]["tools"][tool]
    def choose(tool, candidates):
        enabled=[sid for sid in candidates if rule(sid,tool)!="off"]
        return [sid for sid in enabled if tool in policies[sid]["preferred"]] or enabled
    routing={s["id"]:dict(task="",confirm=False,materials=False,search=False) for s in seats}
    preflight=[]
    if spec["memory_ids"]:
        for s in seats:
            sid=s["id"]
            if s["blind"] or rule(sid,"materials")=="off":
                continue
            routing[sid]["materials"]=True
            if rule(sid,"materials")=="ask":
                preflight.append([sid,"materials"])
    if spec["mode"]=="work":
        fmt=spec.get("deliverable","text")
        if isinstance(fmt,list):
            owners=distribute(fmt,{k:choose(k,routing) for k in fmt},seats)
            for sid,row in routing.items():
                jobs=[k for k in fmt if owners[k]==sid]
                if not jobs and "text" not in fmt and rule(sid,"text")!="off":
                    jobs=["text"]
                checks=[k for k in jobs if rule(sid,k)=="ask"]
                row.update(tasks=jobs,task=jobs[0] if jobs else "",confirm=bool(checks),checks=checks)
        else:
            makers=choose(fmt,routing)
            if not makers:
                raise ValueError("没有模型获准交付此类型，请更换参与者或调整工具权限。")
            for sid,row in routing.items():
                task=fmt if sid in makers else "text" if fmt!="text" and rule(sid,"text")!="off" else ""
                row.update(task=task,confirm=bool(task and rule(sid,task)=="ask"))
        if spec.get("work_query"):
            researchers=choose("search",[sid for sid,row in routing.items() if row["task"]])
            if not researchers:
                raise ValueError("没有执行席位获准联网检索。")
            sid=researchers[0]
            routing[sid]["search"]=True
            if rule(sid,"search")=="ask":
                preflight.append([sid,"search"])
    return dict(routes=routing,preflight=preflight)


def workers(spec):
    plan=spec.get("tool_plan")
    return [s["id"] for s in spec["seats"] if not plan or plan["routes"][s["id"]]["task"]]


def verify(spec, profiles):
    expected=plan(spec,profiles)
    previous=spec.get("tool_plan")
    if previous is None:
        previous=plan(spec,{s["model"]:{} for s in spec["seats"]})
    if expected!=previous:
        raise ValueError("工具权限或分工已更改，请重新创建讨论。")
    return expected
