"""Local Work file builders. Input is data, never executed as code or used as a path."""
import ast
from io import BytesIO
from . import tool_policy
import json
import math
import os
from pathlib import Path
import re
import struct
from zipfile import ZipFile, ZIP_DEFLATED

FORMATS = {
    'xlsx': '为一个工作表制作数据，列名和数据行列数一致。只返回 JSON {"columns":["列名","金额"],"rows":[["项目",100]]}，1 至 20 列，1 至 500 行。仅文字、数字和空值。未知数据须标明，不得编造。',
    'pptx': '制作 1 至 6 张演示文稿，标题最多 32 字，正文最多 150 字。只返回 JSON {"slides":[{"title":"标题","body":"简明内容"}]}。',
    'docx': '按批准的分工撰写可直接编入 Word 报告的正文，使用 Markdown 标题，明确数据来源、假设与未证实内容。',
    'pdf': '按批准的分工撰写可直接编入 PDF 报告的正文，使用 Markdown 标题，明确数据来源、假设与未证实内容。',
    'code': '每席都要交付完整 Python 源文件。只返回 JSON {"files":{"module.py":"完整源码"}}，可多个文件。只用 ASCII 简单文件名，文件之间分工明确，不要覆盖其他席位文件，不声称运行过。',
    'stl': '根据分工设计一组实心几何体，坐标和尺寸均使用毫米。各席约定统一坐标原点。只返回 JSON {"parts":[{"shape":"box","center":[0,0,0],"size":[40,30,5]},{"shape":"cylinder","center":[0,0,8],"radius":5,"height":10}]}。使用实际设计尺寸。支持长方体和竖直圆柱，不支持布尔运算，每席最多32个零件。',
    'mp4': '为无声图文短片撰写精炼分镜。只返回 JSON {"slides":[{"title":"短标题","body":"屏幕说明"}]}，每席一至三页。标题不超过24个字，说明不超过70个字。禁止空白占位文字。',
}
MIME = {'docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'pptx':'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'pdf':'application/pdf','code':'application/zip','stl':'model/stl','mp4':'video/mp4'}
SCHEMA = """
CREATE TABLE IF NOT EXISTS nx_deliveries(job TEXT PRIMARY KEY,fmt TEXT NOT NULL,content BLOB NOT NULL);
"""

def need(ok, message='模型没有按约定交付有效数据，请检查各席位的回复。'):
    if not ok:
        raise ValueError(message)

def unique(pairs):
    out = {}
    for k,v in pairs:
        need(k not in out)
        out[k]=v
    return out

def payload(text):
    need(isinstance(text,str) and len(text)<=150000)
    src=re.sub(r'^' + chr(96)*3 + r'(?:json)?\s*|\s*' + chr(96)*3 + r'$', '', text.strip(),flags=re.I)
    try:
        value=json.loads(src,object_pairs_hook=unique)
    except (json.JSONDecodeError,RecursionError):
        raise ValueError('模型未返回完整 JSON，请检查输出上限和交付格式。') from None
    need(isinstance(value,dict))
    return value

def code_bundle(rows):
    buf=BytesIO()
    used=set()
    with ZipFile(buf,'w',compression=ZIP_DEFLATED) as z:
        for seat,part in rows:
            files=part.get('files')
            need(isinstance(files,dict) and 1<=len(files)<=12)
            for name,src in files.items():
                need(re.fullmatch('[A-Za-z_][A-Za-z_0-9]{0,62}[.]py',name)
                     and not re.fullmatch(r'(?i)(aux|prn|con|nul|com[0-9]|lpt[0-9])\.py',name),'源文件名不符合要求。')
                need(isinstance(src,str) and src.strip() and len(src)<100000)
                try:
                    tree=ast.parse(src)
                    need(tree.body)
                    compile(tree,name,'exec',dont_inherit=True)
                except (SyntaxError,ValueError,RecursionError,OverflowError):
                    raise ValueError('Python 文件未通过语法检查。') from None
                folder='' if name.lower() not in used else 'seat_'+seat+'/'
                used.add(name.lower())
                z.writestr(folder+name,src.encode('utf-8'))
    return buf.getvalue()

def dimension(x):
    need(type(x) in (int,float) and 0.001<=x<=100000,'请检查零件尺寸。')
    return x

def vec(t):
    need(isinstance(t,list) and len(t)==3 and all(type(i) in (int,float) and -100000<=i<=100000 for i in t))
    return t

def stl(rows):
    facets=bytearray()
    def tri(a,b,c):
        # STL stores float32 coordinates. Reject faces that collapse at this precision.
        a,b,c=(struct.unpack('<3f',struct.pack('<3f',*point)) for point in (a,b,c))
        x,y,z=[b[i]-a[i] for i in range(3)]
        u,v,w=[c[i]-a[i] for i in range(3)]
        n=(y*w-z*v,z*u-x*w,x*v-y*u)
        length=math.hypot(*n)
        need(length>0)
        facets.extend(struct.pack('<12fH',*[t/length for t in n],*a,*b,*c,0))
    for _,part in rows:
        shapes=part.get('parts')
        need(isinstance(shapes,list) and 1<=len(shapes)<=32)
        for obj in shapes:
            need(isinstance(obj,dict))
            x,y,z=vec(obj.get('center'))
            if obj.get('shape')=='box':
                a,b,h=map(dimension,vec(obj.get('size')))
                points=[(x+i*a/2,y+j*b/2) for i,j in ((-1,-1),(1,-1),(1,1),(-1,1))]
            else:
                need(obj.get('shape')=='cylinder','仅支持长方体和竖直圆柱。')
                r,h=dimension(obj.get('radius')),dimension(obj.get('height'))
                points=[(x+r*math.cos(i*math.tau/48),y+r*math.sin(i*math.tau/48)) for i in range(48)]
            l,t=z-h/2,z+h/2
            for p,q in zip(points,points[1:]+points[:1]):
                tri((x,y,l),(*q,l),(*p,l))
                tri((x,y,t),(*p,t),(*q,t))
                tri((*p,l),(*q,l),(*q,t))
                tri((*p,l),(*q,t),(*p,t))
    return b'AI Nexus | millimetres'.ljust(80,b' ')+struct.pack('<I',len(facets)//50)+facets

def build(ctx,fmt):
    from .languages import seat_title
    state=ctx.state
    routes=ctx.spec.get("tool_plan",{}).get("routes")
    def owns(sid):
        return routes is None or fmt in tool_policy.tasks(routes[sid])
    seats=[s for s in state["seats"] if owns(s["id"])]
    def output(s):
        sid=s["id"]
        key=tool_policy.output_key(sid,fmt,routes[sid]) if routes else sid
        return state['outputs'].get(key)
    need(seats and state['approved'] and all(output(s) for s in seats))
    if fmt=='text':
        return ('\ufeff'+'\r\n\r\n'.join(seat_title(ctx.spec,s)+'\r\n'+output(s) for s in seats)).encode('utf8')
    if fmt in ('docx','pdf'):
        from .document_export import render_document
        sections=[dict(heading=seat_title(ctx.spec,s), body=output(s)) for s in seats]
        return render_document(fmt,ctx.spec['question'],sections)
    rows=[(s['id'],payload(output(s))) for s in seats]
    if fmt=='xlsx':
        return workbook(rows)
    if fmt=='pptx':
        return slides(rows)
    if fmt=='code':
        return code_bundle(rows)
    if fmt=='stl':
        return stl(rows)
    return video(ctx,rows)

FILENAMES = dict(text='文字成果.txt',docx='报告.docx',pdf='报告.pdf',xlsx='表格.xlsx',
                 pptx='演示文稿.pptx',code='Python代码包.zip',mp4='图文短片.mp4',stl='三维模型.stl')


def _render(ctx,fmt):
    ctx.check()
    try:
        content=build(ctx,fmt)
        need(content and len(content)<=40_000_000,'交付文件过大。')
        return dict(fmt=fmt,bytes=len(content),ready=True),content
    except Exception as exc:
        message=str(exc) if type(exc) is ValueError else '文件生成失败，请检查本地渲染环境和输出格式。'
        return dict(fmt=fmt,ready=False,error=message),None


def finish(ctx,fmt):
    # Keep one immutable blob per job. Single files and pre-existing downloads stay unchanged.
    if isinstance(fmt,list):
        items=[]
        buf=BytesIO()
        with ZipFile(buf,'w') as archive:
            for key in fmt:
                item,part=_render(ctx,key)
                items.append(item)
                if part:
                    archive.writestr(FILENAMES[key],part)
        content=buf.getvalue() if any(i["ready"] for i in items) else None
        fmt="bundle"
        info=dict(fmt=fmt,items=items,ready=all(i["ready"] for i in items),bytes=len(content or b''))
    else:
        info,content=_render(ctx,fmt)
    ctx.check()
    if content:
        with ctx.service.db() as db:
            db.execute('INSERT OR REPLACE INTO nx_deliveries(job,fmt,content) VALUES(?,?,?)',(ctx.id,fmt,content))
    return info

def fetch(service,b):
    need(isinstance(b,dict) and isinstance(b.get('id'),str))
    with service.db() as db:
        row=db.execute("""SELECT d.fmt,d.content FROM nx_deliveries d JOIN nx_jobs j ON d.job=j.id
                          WHERE j.id=? AND j.status='completed' AND j.kind='meeting'""",(b['id'],)).fetchone()
    missing='未找到已完成的交付文件。'
    need(row,missing)
    target=b.get("fmt",row[0])
    need(isinstance(target,str),missing)
    if row[0]=="bundle":
        if target=="bundle":
            return row[1],"application/zip"
        need(target in FILENAMES,missing)
        with ZipFile(BytesIO(row[1])) as archive:
            name=FILENAMES[target]
            need(name in archive.namelist(),missing)
            return archive.read(name),MIME.get(target,"text/plain; charset=utf-8")
    need(row[0] in MIME and row[0]==target,missing)
    return row[1],MIME[row[0]]

def workbook(rows):
    import xlsxwriter
    buf=BytesIO()
    with xlsxwriter.Workbook(buf,{"in_memory":True,"strings_to_formulas":False,"strings_to_urls":False}) as book:
        head=book.add_format(dict(bg_color="#105950",font_color="white",bold=True,valign="vcenter"))
        cell=book.add_format(dict(text_wrap=True,valign="top"))
        for seat,part in rows:
            columns,values=part.get("columns"),part.get("rows")
            need(isinstance(columns,list) and 1<=len(columns)<=20
                 and all(isinstance(x,str) and x.strip() and len(x)<=100 for x in columns))
            need(isinstance(values,list) and 1<=len(values)<=500)
            sheet=book.add_worksheet(seat)
            sheet.freeze_panes(1,0)
            sheet.set_column(0,len(columns)-1,26)
            sheet.set_row(0,28)
            sheet.write_row(0,0,columns,head)
            for i,row in enumerate(values,1):
                need(isinstance(row,list) and len(row)==len(columns))
                for value in row:
                    need(value is None or (isinstance(value,str) and len(value)<=32000)
                         or (type(value) in (float,int) and math.isfinite(value)))
                sheet.write_row(i,0,row,cell)
            sheet.autofilter(0,0,len(values),len(columns)-1)
    return buf.getvalue()


def slides(rows):
    from pptx import Presentation
    from pptx.util import Inches,Pt
    from pptx.dml.color import RGBColor
    from pptx.enum.text import MSO_AUTO_SIZE
    deck=Presentation()
    deck.slide_width,deck.slide_height=Inches(13.333),Inches(7.5)
    for seat,part in rows:
        pages=part.get("slides")
        need(isinstance(pages,list) and 1<=len(pages)<=6)
        for page in pages:
            need(isinstance(page,dict))
            slide=deck.slides.add_slide(deck.slide_layouts[6])
            for key,limit,y,h,size,color in (("title",32,1.15,1.55,32,"105950"),("body",150,2.85,4,21,"22374D"),
                                              ("footer",60,.38,.48,13,"4D766D")):
                value=page.get(key) if key!="footer" else f"AI NEXUS    /    {seat}     ·     {len(deck.slides):02}"
                need(isinstance(value,str) and 0<len(value.strip())<=limit)
                frame=slide.shapes.add_textbox(Inches(.9), Inches(y), Inches(11.5), Inches(h)).text_frame
                frame.word_wrap=True
                frame.auto_size=MSO_AUTO_SIZE.TEXT_TO_FIT_SHAPE
                frame.text=value
                for p in frame.paragraphs:
                    p.font.size=Pt(size)
                    p.font.name="Microsoft YaHei"
                    p.font.bold=key!="body"
                    p.font.color.rgb=RGBColor.from_string(color)
                    p.line_spacing=1.18
    buf=BytesIO()
    deck.save(buf)
    return buf.getvalue()


def video(ctx,rows):
    import av
    from PIL import Image, ImageDraw, ImageFont
    slides=[]
    for _,part in rows:
        pages=part.get('slides')
        need(isinstance(pages,list) and 1<=len(pages)<=3)
        for slide in pages:
            need(isinstance(slide,dict))
            for key,limit in [('title',24),('body',70)]:
                text=slide.get(key)
                need(isinstance(text,str) and 0<len(text.strip())<=limit,'分镜缺少文字或超出字数限制。')
            slides.append(slide)
    root=Path(os.environ.get('WINDIR','C:/Windows'))/'Fonts'
    font=lambda n,b=False: ImageFont.truetype(str(root/('msyhbd.ttc' if b else 'msyh.ttc')),n)
    title,body,info=font(54,True),font(32),font(21,True)
    buf=BytesIO()
    with av.open(buf,'w',format='mp4') as out:
        stream=out.add_stream('libx264',rate=20)
        stream.cctx.width,stream.cctx.height=1280,720
        stream.cctx.pix_fmt='yuv420p'
        stream.cctx.options={'preset':'veryfast','crf':'22'}
        stream.cctx.thread_count=3
        def wrap(text,style):
            lines=['']
            for c in ' '.join(text.split()):
                if style.getlength(lines[-1]+c)>990:
                    lines.append('')
                lines[-1]+=c
            return '\n'.join(lines)
        for i,slide in enumerate(slides):
            canvas=Image.new('RGB',(1280,720),'#0c2330')
            draw=ImageDraw.Draw(canvas)
            for r in range(630,80,-50):
                draw.ellipse((1290-r,-20-r,1290+r,-20+r),outline='#19444d',width=2)
            draw.rounded_rectangle((96,82,111,107),radius=6,fill='#58dfbc')
            draw.text((128,80),'AI NEXUS    /    WORK',font=info,fill='#90eed6')
            draw.text((1180,80),f'{i+1:02}    /    {len(slides):02}',font=info,anchor='ra',fill='#90eed6')
            text_layer=Image.new('RGBA',canvas.size)
            ink=ImageDraw.Draw(text_layer)
            ink.multiline_text((96,189),wrap(slide['title'],title),font=title,fill='white',spacing=10)
            ink.multiline_text((99,387),wrap(slide['body'],body),font=body,fill='#d4e8ec',spacing=16)
            for j in range(100):
                if j%10==0:
                    ctx.check()
                frame=canvas.copy()
                dy=round(34*max(0,1-j/14)**3)
                frame.paste(text_layer,(0,dy),text_layer)
                pen=ImageDraw.Draw(frame)
                pen.rectangle((96,628,1184,632),fill='#27505a')
                pen.rectangle((96,628,96+1088*(i+(j+1)/100)/len(slides),632),fill='#57dfb8')
                if j<8 or j>93:
                    frame=Image.blend(canvas,frame,min((j+1)/8,(100-j)/7))
                for packet in stream.encode(av.VideoFrame.from_image(frame)):
                    out.mux(packet)
        for packet in stream.encode():
            out.mux(packet)
    return buf.getvalue()
