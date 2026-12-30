"""Project-scoped, Windows-account-bound recovery for unfinished edits only."""
import json

from . import providers

SCHEMA = """
CREATE TABLE IF NOT EXISTS nx_draft_settings(
 id INTEGER PRIMARY KEY CHECK (id=1), enabled INTEGER NOT NULL, epoch TEXT NOT NULL);
INSERT OR IGNORE INTO nx_draft_settings VALUES(1,1,lower(hex(randomblob(16))));
CREATE TABLE IF NOT EXISTS nx_drafts(
 project TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload BLOB);
"""

PREFIX = b'AI Nexus draft v1\0'
LIMIT = 2 * 1024 * 1024


def _encode(project, value):
    if value is None:
        return None
    if not isinstance(value, dict) or not set(value) <= {'home', 'discussion', 'teams', 'active', 'chats', 'flow', 'board'}:
        raise ValueError('草稿内容无效')

    def check(node, depth=0):
        if depth > 15:
            raise ValueError('草稿内容无效')
        if isinstance(node, dict):
            for k, v in node.items():
                if k.lower().replace('_', '') in {
                        'proto', 'constructor', 'prototype', 'password', 'secret', 'apikey',
                        'authorization', 'key', 'passphrase', 'session', 'privatechat'}:
                    raise ValueError('草稿内容无效')
                check(v, depth+1)
        elif isinstance(node, list):
            for v in node:
                check(v, depth+1)

    check(value)
    data = json.dumps([project, value], ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
    if len(data) > LIMIT:
        raise ValueError('当前项目的草稿超过 2 MB，请先保存或清理部分内容')
    return providers._dpapi(PREFIX + data, True)


def read(db):
    enabled, epoch = db.execute('SELECT enabled,epoch FROM nx_draft_settings').fetchone()
    projects = {}
    if enabled:
        for project, revision, payload in db.execute('SELECT project,revision,payload FROM nx_drafts'):
            entry = projects[project] = dict(revision=revision)
            if payload is None:
                continue
            try:
                raw = providers._dpapi(payload, False)
                if not raw.startswith(PREFIX):
                    raise ValueError()
                owner, value = json.loads(raw[len(PREFIX):])
                if owner != project or not isinstance(value, dict):
                    raise ValueError()
                entry['value'] = value
            except (ValueError, TypeError, providers.ProviderError):
                # One unavailable account-bound draft must not prevent startup.
                entry['unavailable'] = True
    return dict(enabled=bool(enabled), epoch=epoch, projects=projects)


def request(app, body):
    action = body.get('action')
    with app.lock, app.db() as db:
        if action == 'settings':
            with app.privacy.guard:
                app.privacy.verify(body.get('current'))
        db.execute('BEGIN IMMEDIATE')
        enabled, epoch = db.execute('SELECT enabled,epoch FROM nx_draft_settings').fetchone()
        if epoch != body.get('epoch'):
            return dict(conflict=True)
        if action == 'settings':
            new = body.get('enabled')
            if type(new) is not bool or body.get('confirmed') is not True:
                raise ValueError('请确认草稿设置')
            db.execute('DELETE FROM nx_drafts')
            db.execute('UPDATE nx_draft_settings SET enabled=?,epoch=lower(hex(randomblob(16)))', (new,))
            return dict(enabled=new, epoch=db.execute('SELECT epoch FROM nx_draft_settings').fetchone()[0])
        project = body.get('project')
        if action != 'save' or not enabled or 'value' not in body or not isinstance(project, str):
            raise ValueError('请检查草稿设置')
        if project != 'local' and not db.execute(
                "SELECT 1 FROM nx_records WHERE kind='project' AND id=?", (project,)).fetchone():
            raise ValueError('找不到项目')
        row = db.execute('SELECT revision FROM nx_drafts WHERE project=?', (project,)).fetchone()
        revision = row[0] if row else 0
        if type(body.get('revision')) is not int or revision != body['revision']:
            return dict(conflict=True)
        # Keep the revision even after a successful submission. A stale tab
        # cannot bring back a sent message or another project's cleared text.
        db.execute('INSERT OR REPLACE INTO nx_drafts VALUES(?,?,?)',
                   (project, revision + 1, _encode(project, body['value'])))
        return dict(revision=revision + 1)
