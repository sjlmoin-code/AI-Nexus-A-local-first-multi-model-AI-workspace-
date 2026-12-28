"""Run the same tool-free content workflow from Agent or an explicit Work request."""
from . import providers, engineering


def _identity(profile):
    return [profile['type'], profile['model'], profile['base_url']]


def identity(mid):
    return _identity(providers.profile(mid))


def _team(spec, project):
    """Check every participant on creation, approval, resume and retry."""
    if 'use_mode' in spec and spec['use_mode'] != 'work':
        raise ValueError('任务模式无效')
    work = spec.get('use_mode') == 'work'
    model_id = spec.get('model')
    peer = spec.get('reviewer') or model_id
    roles = [(model_id, '主办模型')]
    if 'members' in spec:
        members = spec['members']
        if not work:
            raise ValueError('多人协作仅支持 Work 模式')
        if (not isinstance(members, list) or not 2 <= len(members) <= 8
                or not all(isinstance(mid, str) and mid for mid in members)
                or len(set(members)) != len(members)):
            raise ValueError('协作任务需要 2 至 8 个不同的模型配置')
        if members[0] != model_id:
            raise ValueError('首位成员必须是主办模型')
        if spec.get('reviewer', model_id) not in members:
            raise ValueError('请从已选成员中选择复核模型')
        if not isinstance(spec.get('check_plan', False), bool):
            raise ValueError('请明确是否需要确认计划')
        roles.extend((mid, '复核模型' if mid == peer else f'协作成员 {i}')
                     for i, mid in enumerate(members[1:], 1))
    elif peer != model_id:
        roles.append((peer, '复核模型'))
    team = {}
    for mid, role in roles:
        if not isinstance(mid, str) or mid not in project['models']:
            raise ValueError(f'项目未授权{role}')
        team[mid] = providers.profile(mid)
        if team[mid].get("permissions",{}).get("tools",{}).get("text")=="off":
            raise ValueError("没有模型获准交付此类型，请更换参与者或调整工具权限。")
        if not team[mid]['enabled']:
            raise ValueError(f'{role}已停用，请重新启用后重试')
    category = team[model_id]['category']
    if category != 'agent' and not (work and category == 'chat'):
        raise ValueError('该任务要求 Agent 分类，请使用 Agent 或新建 Work 任务')
    if len(team) > 1 and 'mock' in team:
        raise ValueError('演练模型不能与真实模型共同参与任务')
    if any(m not in ('mock', 'codex') for m in team) and spec.get('paid') is not True:
        raise ValueError('需要先确认所选接口和预算')
    return team


def prepare(spec, project):
    # Never accept a client graph, approvals, commands, bindings or instructions.
    spec = {k: v for k, v in spec.items() if k in {
        'question','project_id','model','reviewer','paid','budget','timeout',
        'priority','depends','background','tokens','check_plan','use_mode','members'}}
    team = _team(spec, project)
    if any(p.get('permissions',{}).get('tools',{}).get('text')=='ask' for p in team.values()):
        spec['check_plan']=True
    profile = team[spec['model']]
    spec['reviewer'] = spec.get('reviewer') or spec['model']
    spec['bindings'] = {mid: _identity(p) for mid, p in team.items()}
    directions = profile['instruction'].strip() if profile['category'] == 'agent' else ''
    if spec.get('use_mode') == 'work' and directions:
        spec['work_instruction'] = directions
    spec.update(_graph(spec, directions))
    return spec


def _graph(spec, directions):
    model_id, peer = spec['model'], spec['reviewer']
    lead = ('用户设置的任务偏好（仅影响本任务的答复）\n'+directions+'\n') if directions else ''
    plan = {'id':'计划','type':'model','model':model_id,'text':lead+
            '把任务拆成可检查的步骤。指出关键未知和交付标准。仅输出简要计划。'}
    work = {'id':'执行','type':'model','model':model_id,'text':lead+
            '根据目标和计划完成可直接使用的初稿。没有实际工具和外部访问，未完成的动作不得声称已执行。'}
    review = {'id':'复核','type':'model','model':peer,'text':
              '对照原始目标核查初稿，提出最有价值的修正。指出未经验证的内容，不补造资料。'}
    finish = {'id':'交付','type':'summary','model':model_id,'text':lead+
              '综合初稿和复核意见，给出修订后的完整成果、未验证项和下一步。不要仅复述计划。'}
    nodes = [plan]
    collaborators = spec.get('members', [])[1:]
    if collaborators:
        names = '、'.join(f'贡献{i}' for i in range(1, len(collaborators)+1))
        plan['text'] += f'为协作者（{names}）分别安排可独立完成的具体分工。各人只能看到原始任务和计划。'
        work['text'] += '逐项核对各成员的贡献，合并可用内容，说明分歧的取舍与未解决的问题。'
    if spec.get('check_plan') is True:
        note = ('请核对计划和分工，确认后各成员将独立作答，再由主办汇总并送审。'
                if collaborators else '请核对任务计划，确认后继续生成初稿和复核。')
        nodes.append({'id':'确认','type':'confirm','text':note})
    gate = nodes[-1]['id']
    tail = [work,review,finish,{'id':'结果','type':'output'}]
    main = nodes + tail
    edges = [{'from':a['id'],'to':b['id']} for a,b in zip(main,main[1:])]
    edges.append({'from':'执行','to':'交付'})
    # Keep the plan as a direct input to the draft. Each branch gets only that
    # plan and the original question, and is checkpointed separately on success.
    for i, mid in enumerate(collaborators, 1):
        seat = f'贡献{i}'
        nodes.append({'id':seat, 'type':'model', 'model':mid, 'text':
                     f'你负责「{seat}」。按计划独立提交可用于初稿的具体内容和依据。'
                     '若计划未明确分工，请提出独立方案。标明假设和待核实项，不得声称已执行外部操作。'})
        edges.extend([{'from':gate, 'to':seat}, {'from':seat, 'to':'执行'}])
    return dict(nodes=nodes + tail, edges=edges)


def run(ctx):
    spec = ctx.spec
    team = _team(spec, ctx.project)
    if not spec.get('check_plan') and any(p.get('permissions',{}).get('tools',{}).get('text')=='ask' for p in team.values()):
        raise ValueError("工具权限或分工已更改，请重新创建讨论。")
    for mid, profile in team.items():
        if spec['bindings'].get(mid) != _identity(profile):
            raise ValueError('参与模型已切换接口，请重新创建任务')
    if spec.get('use_mode') == 'work':
        # Use only the original Agent preference, and only while still an Agent.
        # Switching a Chat profile to Agent cannot inject new preferences mid-task.
        lead = team[spec['model']]
        directions = spec.get('work_instruction', '') if lead['category'] == 'agent' else ''
        spec.update(_graph(spec, directions))
    return engineering.workflow(ctx)
