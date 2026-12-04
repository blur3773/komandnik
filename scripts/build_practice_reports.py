"""Build formal Word reports from checked-in Markdown, preserving editable tables."""
import argparse
from pathlib import Path
import re
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor

ROOT = Path(__file__).resolve().parent.parent


def paragraph(doc, text, center=False, size=None):
    p = doc.add_paragraph(text)
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER if center else WD_ALIGN_PARAGRAPH.JUSTIFY
    if center:
        p.paragraph_format.first_line_indent = Inches(0)
    if size:
        for r in p.runs:
            r.font.size = Pt(size)
    return p


def table(doc, lines):
    rows = [[v.strip() for v in line.strip('|').split('|')] for line in lines]
    rows = [row for row in rows if not all(re.fullmatch(r'[-: ]+', v) for v in row)]
    t = doc.add_table(rows=len(rows), cols=len(rows[0]))
    t.autofit = False
    widths = [1500, 4100, 3740] if len(rows[0]) == 3 else [4670] * len(rows[0])
    if len(rows[0]) == 3 and rows[0][0] in {'Требование', 'Модель'}:
        widths = [2300, 3600, 3440]
    for c,w in zip(t._tbl.tblGrid.gridCol_lst, widths): c.set(qn('w:w'), str(w))
    tw = t._tbl.tblPr.find(qn('w:tblW')); tw.set(qn('w:type'), 'dxa'); tw.set(qn('w:w'), str(sum(widths)))
    for ri, row in enumerate(rows):
        for ci, text in enumerate(row):
            cell = t.cell(ri, ci); cell.width = Inches(widths[ci] / 1440)
            cell.text = text
            tcpr = cell._tc.get_or_add_tcPr()
            shade = OxmlElement('w:shd'); shade.set(qn('w:fill'), '275A84' if ri == 0 else ('EEF4F8' if ri % 2 == 0 else 'FFFFFF')); tcpr.append(shade)
            borders = OxmlElement('w:tcBorders')
            for edge in ['top','left','bottom','right']:
                node=OxmlElement('w:'+edge); node.set(qn('w:val'),'single');node.set(qn('w:sz'),'5');node.set(qn('w:color'),'D9D9D9');borders.append(node)
            tcpr.append(borders)
            margins=OxmlElement('w:tcMar')
            for edge in ['top','left','bottom','right']:
                node=OxmlElement('w:'+edge);node.set(qn('w:w'),'80');node.set(qn('w:type'),'dxa');margins.append(node)
            tcpr.append(margins)
            for p in cell.paragraphs:
                p.paragraph_format.first_line_indent = Inches(0)
                p.paragraph_format.space_after = Pt(2)
                p.paragraph_format.line_spacing = 1.0
                p.alignment = WD_ALIGN_PARAGRAPH.CENTER if ri == 0 else WD_ALIGN_PARAGRAPH.LEFT
                for r in p.runs:
                    r.font.size = Pt(10.5); r.bold = ri == 0
                    if ri == 0:r.font.color.rgb = RGBColor(255,255,255)
        pr=t.rows[ri]._tr.get_or_add_trPr();pr.append(OxmlElement('w:cantSplit'))
        if ri == 0:pr.append(OxmlElement('w:tblHeader'))
    doc.add_paragraph()


def build(source, target, diagrams=False, evidence=None):
    doc=Document()
    sec=doc.sections[0]
    sec.page_width=Inches(8.5);sec.page_height=Inches(11)
    sec.left_margin=Inches(.95);sec.right_margin=Inches(.7)
    sec.top_margin=sec.bottom_margin=Inches(.7)
    for name in ['Normal','Title','Heading 1','Heading 2']:
        style=doc.styles[name];style.font.name='Times New Roman';style.font.color.rgb=RGBColor(0,0,0)
        for border in list(style._element.iter(qn('w:pBdr'))):
            border.getparent().remove(border)
        fonts=style._element.get_or_add_rPr().find(qn('w:rFonts'))
        if fonts is not None:
            for key in list(fonts.attrib):
                if 'Theme' in key:del fonts.attrib[key]
            fonts.set(qn('w:ascii'),'Times New Roman');fonts.set(qn('w:hAnsi'),'Times New Roman');fonts.set(qn('w:eastAsia'),'Times New Roman')
    normal=doc.styles['Normal'];normal.font.size=Pt(12)
    normal.paragraph_format.line_spacing=1.1;normal.paragraph_format.space_after=Pt(7)
    normal.paragraph_format.first_line_indent=Inches(.4)
    doc.styles['Heading 1'].font.size=Pt(17);doc.styles['Heading 2'].font.size=Pt(14)
    for name in ['Title','Heading 1','Heading 2']:
        doc.styles[name].paragraph_format.first_line_indent=Inches(0)
    text=source.read_text()
    title=text.splitlines()[0].removeprefix('# ')
    paragraph(doc,'Институт перспективных технологий\nи индустриального программирования',True,14)
    paragraph(doc,'Кафедра индустриального программирования',True,13)
    doc.add_paragraph();paragraph(doc,'Дисциплина «Создание программного обеспечения»',True,14)
    doc.add_paragraph();p=doc.add_paragraph('ОТЧЁТ',style='Title');p.alignment=WD_ALIGN_PARAGRAPH.CENTER
    paragraph(doc,title,True,17)
    paragraph(doc,'Монолитное веб-приложение для управления\nпроектами и задачами команды',True,14)
    for _ in range(3):doc.add_paragraph()
    for line in ['Выполнили','Тараканов Леонид Валентинович','Абаляев Никита Дмитриевич','Изосимов Максим Игорьевич','Группа ЭФБО-11-24']:
        p=paragraph(doc,line);p.alignment=WD_ALIGN_PARAGRAPH.RIGHT;p.paragraph_format.first_line_indent=Inches(0)
    doc.add_paragraph();paragraph(doc,'Москва 2026',True,13)
    pending=[]
    for line in text.splitlines()[1:]:
        if line.startswith('|'):
            pending.append(line);continue
        if pending:table(doc,pending);pending=[]
        if line.startswith('## '):
            doc.add_page_break();doc.add_heading(line[3:],1)
        elif line.strip():
            paragraph(doc,line)
    if pending:table(doc,pending)
    if diagrams:
        for name,caption in [('architecture.png','Архитектура модульного монолита'),('er.png','Упрощённая ER схема проекта')]:
            doc.add_page_break();doc.add_heading(caption,1)
            paragraph(doc,'Схема сохранена из отчёта по практической работе 2. Детализация реализации приведена в разделах 3–6.')
            p=doc.add_paragraph();p.alignment=WD_ALIGN_PARAGRAPH.CENTER
            p.add_run().add_picture(str(ROOT/'docs/evidence'/name),width=Inches(6.3))
            paragraph(doc,caption,True,11)
    captions = {
        'practice21-dashboard.jpg': 'Интерфейс после проверки интеграции',
        'practice21-field-error.jpg': 'Ошибка валидации рядом с полем формы',
        'practice21-session-expired.jpg': 'Возврат ко входу после завершения сессии',
    }
    for file in evidence or []:
        file = file if file.is_absolute() else ROOT/file
        doc.add_page_break(); doc.add_heading(captions.get(file.name, 'Результат проверки приложения'), 1)
        paragraph(doc, 'Локальный учебный стенд, 2 декабря 2026 года. На снимке показаны демонстрационные данные.')
        p=doc.add_paragraph();p.alignment=WD_ALIGN_PARAGRAPH.CENTER
        picture=p.add_run().add_picture(str(file),width=Inches(6.3))
        if picture.height > Inches(7):
            ratio=Inches(7)/picture.height; picture.width=int(picture.width*ratio); picture.height=Inches(7)
    screenshot=ROOT/'docs/evidence/dashboard.png'
    if evidence is None and screenshot.exists():
        doc.add_page_break();doc.add_heading('Интерфейс проверенного приложения',1)
        paragraph(doc,'Локальный стенд Gunicorn с DEBUG=False. На экране показан учебный проект и отредактированная задача.')
        p=doc.add_paragraph();p.alignment=WD_ALIGN_PARAGRAPH.CENTER
        p.add_run().add_picture(str(screenshot),width=Inches(6.3))
    mobile=ROOT/'docs/evidence/mobile.png'
    if evidence is None and not diagrams and mobile.exists():
        doc.add_page_break();doc.add_heading('Мобильный интерфейс: проверка 390 px',1)
        paragraph(doc,'Контейнерный стенд с PostgreSQL. Поле поиска вынесено на отдельную строку; ширина страницы равна ширине экрана, 390 px.')
        p=doc.add_paragraph();p.alignment=WD_ALIGN_PARAGRAPH.CENTER
        p.add_run().add_picture(str(mobile),width=Inches(3))
    sec.different_first_page_header_footer=True
    p=sec.footer.paragraphs[0];p.alignment=WD_ALIGN_PARAGRAPH.CENTER;p.paragraph_format.first_line_indent=Inches(0)
    r=p.add_run();fld=OxmlElement('w:fldSimple');fld.set(qn('w:instr'),'PAGE');r._r.addnext(fld)
    target.parent.mkdir(parents=True,exist_ok=True);doc.save(target);print(target)


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('source',type=Path);parser.add_argument('output',type=Path);parser.add_argument('--diagrams',action='store_true');parser.add_argument('--evidence',nargs='*',type=Path)
    args=parser.parse_args();build(args.source,args.output,args.diagrams,args.evidence)
