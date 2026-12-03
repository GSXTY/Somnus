"""Create synthetic DOCX/PDF and independent CJK bitmap references; no user files."""
import argparse,base64,json,zipfile
import xml.etree.ElementTree as ET
from io import BytesIO
from pathlib import Path
import fitz
from PIL import Image,ImageDraw
from docx import Document
from docx.shared import Inches

def generate(output):
    output=Path(output);output.mkdir(parents=True,exist_ok=True)
    image=Image.new('RGB',(80,50),'#ddecf8');draw=ImageDraw.Draw(image);draw.rectangle((8,8,32,40),fill='#1671ae');draw.ellipse((42,8,72,40),fill='#f3aa1c')
    png=BytesIO();image.save(png,format='PNG')
    document=Document();document.add_heading('Synthetic document preview',0)
    document.add_paragraph('DOCX fixture body: 正文预览，仅测试数据。')
    table=document.add_table(rows=2,cols=2);table.cell(0,0).text='Column A';table.cell(0,1).text='Column B';table.cell(1,0).text='Cell 11';table.cell(1,1).text='Cell 12'
    document.add_picture(BytesIO(png.getvalue()),width=Inches(1.2));document.save(output/'synthetic.docx')
    with zipfile.ZipFile(output/'synthetic.docx') as original, zipfile.ZipFile(output/'synthetic-external.docx','w',zipfile.ZIP_DEFLATED) as external:
        for info in original.infolist():
            data=original.read(info.filename)
            if info.filename=='word/_rels/document.xml.rels':
                relationships=ET.fromstring(data)
                for relationship in relationships:
                    if relationship.get('Type','').endswith('/image'):
                        relationship.set('Target','https://somnus-preview-test.invalid/external.png');relationship.set('TargetMode','External')
                data=ET.tostring(relationships,encoding='utf-8',xml_declaration=True)
            external.writestr(info,data)
    font=Path('C:/Windows/Fonts/simhei.ttf')
    if not font.is_file():raise RuntimeError('Public CJK fixture font unavailable')
    pdf=fitz.open()
    for index in range(2):
        page=pdf.new_page(width=480,height=640)
        page.insert_font(fontname='FixtureCJK',fontfile=str(font))
        page.insert_text((35,65),'中文预览测试' if index==0 else '第二页缩放检查',fontname='FixtureCJK',fontsize=30,color=(0,0,0))
        page.insert_text((35,115),'Synthetic PDF page '+str(index+1),fontsize=17)
        page.draw_rect(fitz.Rect(35,145,180,210),color=(0.1,0.4,0.7),fill=(0.85,0.93,1))
    pdf.subset_fonts();pdf.save(output/'synthetic.pdf',garbage=4,deflate=True)
    pdf.close();pdf=fitz.open(output/'synthetic.pdf')
    for index in range(2):pdf[index].get_pixmap(matrix=fitz.Matrix(1,1),alpha=False).save(output/('pdf-reference-'+str(index+1)+'.png'))
    pdf.close()
    payload={name:base64.b64encode((output/name).read_bytes()).decode() for name in ('synthetic.docx','synthetic-external.docx','synthetic.pdf')}
    (output/'fixtures.json').write_text(json.dumps(payload),encoding='utf-8')
    (output/'fixture-metadata.json').write_text(json.dumps({'synthetic_only':True,'pdf_pages':2,'cjk_text':'中文预览测试','font':'Windows public simhei.ttf embedded and subset','reference_engine':'PyMuPDF','reference_scale':1,'cjk_crop':[30,30,230,80]},indent=2),encoding='utf-8')
    return output

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('output',type=Path);args=parser.parse_args();print(generate(args.output))
