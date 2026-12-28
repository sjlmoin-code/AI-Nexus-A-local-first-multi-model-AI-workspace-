"""Local, explicit retrieval with project / model intersection and source locators."""
import base64, datetime as dt, html, io, math, re, statistics, zipfile
from collections import Counter
from html.parser import HTMLParser
from urllib.parse import parse_qs, urlparse
import httpx


class Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ('script','style','noscript'):
            self.skip += 1

    def handle_endtag(self,tag):
        if tag in ('script','style','noscript'):
            self.skip = max(0,self.skip-1)

    def handle_data(self,data):
        if not self.skip:
            self.parts.append(data)


def extract(name, data):
    raw = base64.b64decode(data,validate=True)
    if len(raw) > 8_000_000:
        raise ValueError("附件超过 8 MB")
    ext = name.lower().split('.')[-1]
    f = io.BytesIO(raw)
    if ext == 'pdf':
        from pypdf import PdfReader
        reader = PdfReader(f)
        out = '\n'.join(f'第 {i+1} 页\n{p.extract_text() or ""}' for i,p in enumerate(reader.pages[:120]))
        if not re.sub(r'第 \d+ 页','',out).strip():
            raise ValueError("未识别文本，请先做 OCR")
    elif ext == 'docx':
        from docx import Document
        with zipfile.ZipFile(f) as archive:
            if sum(p.file_size for p in archive.infolist()) > 50_000_000:
                raise ValueError('压缩文档展开过大')
        f.seek(0)
        doc=Document(f)
        out='\n'.join([p.text for p in doc.paragraphs]+[' | '.join(c.text for c in row.cells) for t in doc.tables for row in t.rows])
    elif ext in ('txt','md','html','htm','csv'):
        try:
            out=raw.decode('utf-8-sig')
        except UnicodeError:
            out=raw.decode('gb18030')
        if ext in ('html','htm'):
            parser=Text()
            parser.feed(out)
            out='\n'.join(parser.parts)
    else:
        raise ValueError("支持 PDF、DOCX、TXT、Markdown、HTML 和 CSV")
    if len(out)>500000:
        raise ValueError("正文超过 50 万字，请拆分导入")
    return out.strip()


def terms(s):
    words = re.findall(r'[a-z0-9_]+|[\u3400-\u9fff]+',s.lower())
    for w in words:
        if w[0].isascii() or len(w)==1:
            yield w
        else:
            yield from (w[i:i+2] for i in range(len(w)-1))


def retrieve(records, spec, models):
    selected = set(spec.get('memory_ids',[]))
    query = set(terms(spec['question']+' '+spec.get('facts','')))
    today=dt.date.today().isoformat()
    hits=[]
    for r in records:
        if r['id'] not in selected or r['project_id']!=spec['project_id'] or r['kind'] not in ('memory','doc'):
            continue
        if r.get('expires') and r['expires'] < today:
            continue
        if not models or not set(models).issubset(r.get('models',[])):
            continue
        chunks=[]
        for pos in range(0,len(r['text']),800):
            chunk=r['text'][pos:pos+940]
            counts=Counter(terms(chunk))
            score=sum(1+math.log(counts[t]) for t in query if t in counts)/math.sqrt(max(1,len(counts)))
            chunks.append((score,-pos,chunk))
        for score,pos,chunk in sorted(chunks,reverse=True)[:2]:
            hits.append((score,{'id':r['id'],'title':r['title'],'text':chunk,
                'source':f"{r.get('source') or r['title']} · 字符 {1-pos}–{len(chunk)-pos}"}))
    return [v for _,v in sorted(hits,key=lambda h:-h[0])[:6]]


def describe_hit(query, title, summary):
    """Attribute only exact fragments in a fetched snippet, never infer eligibility."""
    common=sorted(set(terms(query)) & set(terms(title+' '+summary)))
    sentences=re.split(r'[。！？\n]|(?<=[a-zA-Z])\.\s+',summary)
    def evidence(pattern):
        return next((s.strip()[:240] for s in sentences if re.search(pattern,s,re.I)), '')
    return dict(match='标题或摘要匹配 '+ '、'.join(common[:6]) if common else '检索服务返回，未找到直接词项匹配',
                conditions=evidence(r'申请要求|面向|报名条件|参赛资格|在校|eligible|eligibility|requirements|applicants'),
                deadline=evidence(r'截止|报名时间|申请时间|deadline|apply by|closes on'))


def search(query, engine='web'):
    from . import providers
    if providers.privacy and providers.privacy.cfg['local']:
        raise ValueError('纯本地模式已阻止联网检索')
    query=query.strip()[:200]
    if not query:
        raise ValueError('检索词不能为空')
    rows=[]
    def add(title,url,summary,source):
        if urlparse(url).scheme in ('https','http'):
            rows.append(dict(title=title,url=url,text=summary[:800],source=source,
                             **describe_hit(query,title,summary[:800]),
                             retrieved=dt.datetime.now().isoformat(timespec='seconds')))
    with httpx.Client(timeout=16,headers={'User-Agent':'AI-Nexus/1.0 (personal research)'}) as c:
        if engine=='paper':
            res=c.get('https://api.crossref.org/works',params={'query':query,'rows':8}).raise_for_status()
            for r in res.json()['message']['items']:
                add((r.get('title') or ['无标题'])[0],r.get('URL',''),r.get('publisher','')+' '+str(r.get('issued',{}).get('date-parts','')),'Crossref')
        elif engine=='github':
            res=c.get('https://api.github.com/search/repositories',params={'q':query,'per_page':8}).raise_for_status()
            for r in res.json()['items']:
                add(r['full_name'], r['html_url'],(r.get('description') or '')+' · 更新 '+r.get('updated_at',''),'GitHub')
        elif engine=='wiki':
            res=c.get('https://zh.wikipedia.org/w/api.php',params={'action':'query','list':'search','srsearch':query,'format':'json'}).raise_for_status()
            for r in res.json()['query']['search']:
                add(r['title'],'https://zh.wikipedia.org/?curid='+str(r['pageid']),re.sub('<[^>]+>','',r['snippet']),'Wikipedia')
        else:
            from lxml import html as tree
            res=c.get('https://html.duckduckgo.com/html/',params={'q':query}).raise_for_status()
            for result in tree.fromstring(res.text).xpath('//div[contains(@class,"result__body")]')[:10]:
                anchors=result.xpath('.//a[contains(@class,"result__a")]')
                if anchors:
                    a=anchors[0]
                    url=a.get('href','')
                    add(a.text_content(),parse_qs(urlparse(url).query).get('uddg',[url])[0],result.text_content().strip(),'DuckDuckGo')
    if not rows:
        raise ValueError('检索没有返回可用来源，可能被限流。请换词或切换来源。')
    return rows


def calculate(text):
    import ast,operator
    ops={ast.Add:operator.add,ast.Sub:operator.sub,ast.Mult:operator.mul,ast.Div:operator.truediv,
         ast.Mod:operator.mod,ast.Pow:operator.pow}
    def solve(n):
        if isinstance(n,ast.Constant) and type(n.value) in (float,int):
            v=float(n.value)
        elif isinstance(n,ast.UnaryOp) and isinstance(n.op,ast.USub):
            v=-solve(n.operand)
        elif isinstance(n,ast.BinOp) and type(n.op) in ops:
            v=ops[type(n.op)](solve(n.left),solve(n.right))
        else:
            raise ValueError("仅限算术表达式或逗号分隔的数字")
        if not isinstance(v,(int,float)) or not math.isfinite(v):
            raise ValueError("结果超出范围")
        return v
    if not 0<len(text)<400:
        raise ValueError("输入过长或为空")
    nums=[solve(ast.parse(t.strip(),mode='eval').body) for t in text.replace('，',',').split(',')]
    return str(nums[0]) if len(nums)==1 else f"样本 {len(nums)}，均值 {statistics.mean(nums)}，中位数 {statistics.median(nums)}，总体标准差 {statistics.pstdev(nums)}"

