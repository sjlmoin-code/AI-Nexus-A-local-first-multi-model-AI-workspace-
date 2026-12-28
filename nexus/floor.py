"""Server-side speaking turns. An in-flight response can finish buffering, but
no subsequent model request is dispatched until the floor is released."""
from datetime import datetime
import json
import threading
import time


def read(db, key):
    row = db.execute('SELECT body FROM nx_floor WHERE job=?', (key,)).fetchone()
    return json.loads(row[0]) if row else dict(seq=0, seat='', phase='idle', posts=[])


def _write(db, key, gate):
    db.execute('INSERT OR REPLACE INTO nx_floor(job,body) VALUES(?,?)',
               (key, json.dumps(gate, ensure_ascii=False)))


def command(service, body):
    key = body['id']
    with service.lock, service.db() as db:
        task = db.execute("SELECT kind,status,spec FROM nx_jobs WHERE id=?", (key,)).fetchone()
        if not task or task['kind'] != 'meeting' or task['status'] not in ('running','paused'):
            raise ValueError('当前会议无法发言')
        gate = read(db, key)
        phase, action = gate['phase'], body.get('action')
        if body.get('seq') != gate['seq'] or phase in ('idle','closed'):
            raise ValueError('发言席位已更新，请稍后重试')
        if action == 'hold' and phase in ('speaking','display'):
            gate['phase'] = 'typing'
        elif action == 'release' and phase == 'typing':
            gate['phase'] = 'display' if gate['ready'] else 'speaking'
        elif action == 'say' and phase in ('typing','required'):
            text = body.get('text')
            if not isinstance(text,str) or not 0 < len(text.strip()) <= 24000:
                raise ValueError('每条消息限 1 至 24000 字')
            targets = body.get('targets', [])
            seats = {s['id'] for s in json.loads(task['spec'])['seats']}
            if (not isinstance(targets, list) or len(targets) > len(seats)
                    or not all(isinstance(s, str) and s in seats for s in targets)
                    or len(set(targets)) != len(targets)):
                raise ValueError('请选择本次讨论中的席位')
            gate['posts'].append(dict(text=text.strip(), stamp=datetime.now().astimezone().isoformat(timespec='seconds'),
                                      interrupted=phase=='typing', targets=targets))
            if phase == 'required':
                gate['phase'] = 'idle'
            elif body.get('follow_up') is True:
                gate['phase'] = 'return'
            else:
                # Resume the same response. Its completion drains posts before the next prompt.
                gate['phase'] = 'display' if gate['ready'] else 'speaking'
        elif action == 'delivered' and phase in ('display','return') and gate['ready']:
            gate['phase'] = 'required' if phase == 'return' else 'idle'
        else:
            raise ValueError('发言席位已更新，请稍后重试')
        _write(db, key, gate)
        ctx = service.running.get(key)
        if ctx and hasattr(ctx, 'floor_event'):
            ctx.floor_event.set()
        return gate


def before_turn(ctx, seat):
    if not ctx.spec.get('live_floor'):
        return
    ctx.check()
    with ctx.service.lock, ctx.service.db() as db:
        gate = read(db,ctx.id)
        seq = ctx.state['count'] + 1
        if gate['seq'] == seq:
            return  # Retrying a failed request must preserve an interruption.
        _write(db,ctx.id,dict(seq=seq, seat=seat, phase='speaking', ready=False, posts=[]))


def resume(ctx):
    if not ctx.spec.get('live_floor') or ctx.state['phase'] not in ('chat','duel'):
        return
    ctx.floor_event = threading.Event()
    with ctx.service.db() as db:
        gate = read(db,ctx.id)
    if gate['seq'] and gate['seq'] == ctx.state['count'] and (gate['phase']!='idle' or gate['posts']):
        after_turn(ctx, gate['seat'])


def _commit_posts(ctx, db, gate):
    # Record public contributions and consume the inbox in the same checkpoint.
    state = ctx.state
    for post in gate['posts']:
        targets = post.get('targets', [])
        if targets:
            # The newest selection takes priority, with one pending turn per seat.
            state['requested'] = list(dict.fromkeys(targets + state.get('requested', [])))
        state['history'].append(dict(id=len(state['history'])+1, stage='user', seat='', model='', role='',
                 text=post['text'], stamp=post['stamp'], round=state['round'], side='', new_side='',
                 private=False, interrupted=post['interrupted'], turn=gate['seq'], targets=targets))
    gate['posts'] = []
    db.execute("UPDATE nx_jobs SET state=? WHERE id=? AND status IN ('running','paused')",
               (json.dumps(state, ensure_ascii=False),ctx.id))


def after_turn(ctx, seat):
    if not ctx.spec.get('live_floor'):
        return
    # No vendor stream is held open while the user is thinking. The saved AI
    # response and side change are reused across pauses, failures and restarts.
    start = time.monotonic()
    previous = start
    while True:
        ctx.check()
        ctx.floor_event.clear()
        with ctx.service.lock, ctx.service.db() as db:
            gate = read(db,ctx.id)
            if (gate['seat'],gate['seq']) != (seat,ctx.state['count']):
                raise ValueError('发言顺序不一致')
            changed = not gate['ready']
            gate['ready'] = True
            if gate['phase']=='speaking':
                gate['phase']='display'
            if gate['posts']:
                _commit_posts(ctx,db,gate)
                changed = True
            now = time.monotonic()
            # A background meeting with no viewer need not await an animation.
            # Never expire a user's interruption or their mandatory follow-up.
            if gate['phase']=='display' and now-max(start,getattr(ctx,'viewed_at',0))>5:
                gate['phase']='idle'
                changed=True
            if changed:
                _write(db,ctx.id,gate)
            if gate['phase']=='idle':
                return
            ctx.deadline += now-previous
            previous = now
        ctx.floor_event.wait(.35)
