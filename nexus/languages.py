"""Language choices are task data. Only supported codes enter model instructions."""

NAMES = {"zh-CN": "简体中文", "zh-TW": "繁體中文", "en": "English", "es": "Español",
         "ja": "日本語", "ko": "한국어", "fr": "Français", "de": "Deutsch"}


def settings(data):
    values = {"reply_language": "auto", "file_language": "reply", "ui_language": "zh-CN"}
    for key, default in values.items():
        code = data.get(key, default)
        if not isinstance(code, str) or (code != default and code not in NAMES):
            raise ValueError("请选择支持的语言")
        values[key] = code
    return values


def instruction(spec, *, file=False):
    opts = settings(spec)
    code = opts["file_language"] if file else "reply"
    if code == "reply":
        code = opts["reply_language"]
    if code == "auto":
        fallback = NAMES[opts["ui_language"]]
        rule = ("优先遵循用户明确指定的输出语言，否则使用用户当前问题或原始议题的语言。"
                f"忽略系统指令、资料和示例的语言，无法判断时使用{fallback}。")
    else:
        rule = f"面向用户的{'交付文件内容' if file else '回复'}使用{NAMES[code]}。"
    return rule + "保持代码、专名、数据值、协议标记和 JSON 字段名不变。"


def seat_title(spec, seat):
    """Localize the generic heading while keeping user-assigned names verbatim."""
    role = seat.get('role') or '参与者'
    if role == '参与者':
        choice = settings(spec)
        code = choice['file_language']
        if code == 'reply':
            code = choice['reply_language']
        if code == 'auto':
            return seat['id']
        role = {'zh-CN': '参与者', 'zh-TW': '參與者', 'en': 'Participant', 'es': 'Participante',
                'ja': '参加者', 'ko': '참여자', 'fr': 'Participant', 'de': 'Teilnehmer'}[code]
    return seat['id'] + ' · ' + role
