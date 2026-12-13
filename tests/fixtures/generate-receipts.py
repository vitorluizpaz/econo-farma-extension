"""Receitas sintéticas sem dados pessoais. Recriação: Python + PyMuPDF + Pillow."""
from pathlib import Path
import os
import pymupdf as fitz
from PIL import Image

ROOT = Path(__file__).parent
doc = fitz.open()
page = doc.new_page(width=595, height=842)
font = Path(os.environ.get('RECEIPT_TEST_FONT', '/tmp/Geist-400.ttf'))
# Fonte incorporada TrueType produz CID/ToUnicode, caso ignorado pelo leitor antigo.
page.insert_font(fontname='Receipt', fontfile=str(font))
lines = [
    ('RECEITA DE TESTE - DADOS ILUSTRATIVOS', 16),
    ('Paciente: Pessoa de Exemplo', 13),
    ('Uso oral', 13),
    ('1. Losartana potassica 50 mg - 30 comprimidos - 2 caixas', 14),
    ('Tomar 1 comprimido ao dia.', 12),
    ('2. Levotiroxina sodica 50 mcg - 30 comprimidos - 1 caixa', 14),
    ('Tomar 1 comprimido em jejum.', 12),
    ('3. Quera LP 0,375 mg - 30 comprimidos - 1 caixa', 14),
    ('Tomar conforme orientacao da receita.', 12),
]
y = 80
for text, size in lines:
    page.insert_text((35, y), text, fontsize=size, fontname='Receipt')
    y += 38
page.insert_link({'kind': fitz.LINK_URI, 'from': fitz.Rect(35, 440, 300, 460), 'uri': 'https://example.com/receita-teste'})
doc.save(ROOT / 'receita-digital.pdf', deflate=True)
pix = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
pix.save(ROOT / 'receita.png')
image = Image.open(ROOT / 'receita.png')
image.save(ROOT / 'receita.jpeg', quality=90)
image.rotate(90, expand=True).save(ROOT / 'receita-rotacionada.jpeg', quality=90)
scan = fitz.open()
p = scan.new_page(width=595, height=842)
p.insert_image(p.rect, filename=str(ROOT / 'receita.jpeg'))
scan.save(ROOT / 'receita-escaneada.pdf', deflate=True)
mixed = fitz.open()
mixed.insert_pdf(doc)
p = mixed.new_page(width=595, height=842)
# Segunda página escaneada com outro medicamento, para detectar leitura parcial.
other = fitz.open()
op = other.new_page(width=595, height=842)
op.insert_text((35, 80), '4. Metformina 500 mg - 60 comprimidos - 1 caixa', fontsize=15)
p.insert_image(p.rect, stream=op.get_pixmap(matrix=fitz.Matrix(2,2)).tobytes('png'))
mixed.save(ROOT / 'receita-mista.pdf', deflate=True)
