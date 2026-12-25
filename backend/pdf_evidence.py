"""Conservative page-level transcription from PDF text geometry and vector paths.

No pixel upload or page-specific answers. Read the actual font program, indices,
axes and paths. Leave undecodable formulas and ambiguous curves out.
"""
import colorsys
import hashlib
import logging
import math
import re
from collections import defaultdict
from statistics import median

import pymupdf as fitz

# Missing ToUnicode in embedded symbol subsets. The same glyph index can stand
# for a different operator in another subset. Verify the entire font program.
GLYPHS = {
    '1d3146b21a4dd605c3a539a68ba26450b196fe8ce71d3db344fc41dcb22de192': {1: '×', 2: '='},
    '318b2de2c8a5bdf7fa3f2939cd6fffdf25acc5f1d186c327633a58319f2516cd': {1: '=', 2: '×'},
    'd9ec4d959500300c9b1697c674109c50e499c20603caa9313e1a4f073e9dd676': {1: 'ρ'},
    '080445829bb728d590dad7826c501046e8712e7bec9bfb0a9cda82d0df3844ac': {1: 'ρ'},
}


def glyph_map(page):
    maps = {}
    for xref, ext, _, name, *_ in page.get_fonts():
        if ext == 'cff' and xref:
            program = page.parent.extract_font(xref)[3]
            maps[name.split('+')[-1]] = GLYPHS.get(hashlib.sha256(program).hexdigest(), {})
    return maps


def labels(page):
    matrix = page.rotation_matrix
    result = []
    for block in page.get_text('dict', flags=0)['blocks']:
        for line in block.get('lines', []):
            value = ''.join(s['text'] for s in line['spans']).strip()
            if value and len(value) <= 180:
                result.append((fitz.Rect(line['bbox']) * matrix, value))
    return result


def glyphs(page):
    maps = None
    for span in page.get_texttrace():
        if span['type'] not in (0, 1) or span.get('opacity', 1) < .5:
            continue
        if span['dir'][0] < .99:
            continue
        for code, gid, (x, y), _ in span['chars']:
            char = chr(code)
            if code == 65533:
                if maps is None:
                    maps = glyph_map(page)
                char = maps.get(span['font'], {}).get(gid, '�')
            if not char.isspace():
                yield x, y, span['size'], char


def expression(parts, size):
    if not parts or len(parts) > 65:
        return None
    bases = [p for p in parts if p[2] >= .87 * size]
    if not bases:
        return None
    baseline = median(p[1] for p in bases)
    value = ''
    script = ''
    for x, y, height, c in sorted(parts):
        if not re.fullmatch(r'[A-Za-zΑ-ω0-9+×·*/−.,()-]', c):
            return None
        offset = (y - baseline) / size
        if height < .87 * size and .09 <= abs(offset) <= .63:
            kind = '_' if offset > 0 else '^'
            if not value or not c.isalnum() or not value[-1].isalnum():
                return None
            if kind != script:
                value += kind
            script = kind
        elif abs(offset) <= .12 and .87 * size <= height <= 1.15 * size:
            script = ''
        else:
            return None
        value += c
    if not re.fullmatch(r'[\wΑ-ω(][\wΑ-ω^+×·*/−.,()-]*[\wΑ-ω)]|[\wΑ-ω]', value):
        return None
    if value.count('(') != value.count(')'):
        return None
    return re.sub(r'([×·+−])', r' \1 ', value)


def definitions(chars, lines, symbols, start, size):
    values = {}
    for rect, text in lines:
        if len(text) < 12 or not start < rect.y0 < start + 35 * size:
            continue
        # A separate left column holds a variable, sometimes followed by a
        # superscript footnote. Keep the definition in the same visual row.
        row = [p for p in chars if rect.x0 - 6*size < p[0] < rect.x0 - size
               and rect.y0 < p[1] < rect.y1 + size*.4]
        if not row:
            continue
        h = max(p[2] for p in row)
        base = max(p[1] for p in row if p[2] == h)
        symbol = expression([p for p in row if p[1] >= base - .1*h], h)
        if symbol in symbols:
            values[symbol] = re.sub(r'\d+\)\s*;?$', '', text).rstrip(' ;.')
    return ['%s: %s' % item for item in values.items()] if len(values) >= 2 else []


def inline_equations(page):
    # A single printed equation may be split into several PDF "lines" at
    # subscript/superscript changes, especially on rotated slides.
    result = []
    for block in page.get_text('dict',flags=0)['blocks']:
        lines = block.get('lines',[])
        spans = [s for line in lines for s in line['spans'] if s['text'].strip()]
        if not 2 <= len(spans) <= 48:
            continue
        raw = ''.join(s['text'] for s in spans)
        if raw.count('=')!=1 or '�' in raw or len(raw)>150:
            continue
        if not all(raw.count(a)==raw.count(b) for a,b in [('(',')'),('[',']')]):
            continue
        size = max(s['size'] for s in spans)
        if min(s['size'] for s in spans) > .84*size or size<5:
            continue
        points = [(fitz.Point(s['origin'])*page.rotation_matrix,s) for s in spans]
        tall = [pt.y for pt,s in points if s['size']>.88*size]
        baseline = median(tall)
        if max(tall)-min(tall)>.36*size:
            continue
        value=''
        scripts=0
        last=None
        for pt,s in points:
            offset=(pt.y-baseline)/size
            if abs(offset)>.57 or (last is not None and pt.x<last):
                break
            last=pt.x
            token=s['text']
            if s['size']<=.84*size:
                token=token.strip()
                if not value or abs(offset)<.12 or not re.fullmatch(r'[\w*+−-]{1,6}',token):
                    break
                token=('^' if offset<0 else '_')+token
                scripts+=1
            value+=token
        else:
            if scripts and all(part.strip() for part in value.split('=')):
                result.append('Formel aus PDF-Textpositionen (^ hochgestellt, _ tiefgestellt): '+value)
    return result[:4]


def fractions(page, paths, lines):
    bars = []
    for path in paths:
        rect = path['rect']
        if rect.width >= 8 and rect.height <= 1.2 and len(path['items']) <= 2:
            bars.append(rect)
    inline = inline_equations(page)
    if not bars or len(bars) > 80:
        return inline
    chars = list(glyphs(page))
    result = []
    for ex, ey, size, sign in chars:
        if sign != '=' or not 4 <= size <= 65:
            continue
        for bar in bars:
            mid = (bar.y0 + bar.y1)/2
            if not (.3*size < bar.x0-ex < 1.8*size and 0 <= ey-mid <= .47*size):
                continue
            left = [p for p in chars if ex-3*size < p[0] < ex-.06*size and abs(p[1]-ey)<.55*size]
            lhs = expression(left, size)
            if not lhs or not re.fullmatch(r'[^\W\d_](?:_\w+)?', lhs):
                continue
            near = [p for p in chars if bar.x0-.1*size <= p[0] < bar.x1
                    and mid-1.08*size < p[1] < mid+1.6*size]
            top = expression([p for p in near if p[1] < mid], size)
            bottom = expression([p for p in near if p[1] >= mid], size)
            if not top or not bottom:
                continue
            # Do not silently drop a term to the right of a fraction.
            if any(bar.x1 <= x < bar.x1+1.4*size and abs(y-ey)<.5*size for x,y,_,_ in chars):
                continue
            formula = f'{lhs} = ({top}) / ({bottom})'
            header = [t for r,t in lines if r.y0 < page.rect.height*.08 and
                      re.search(r'\b(?:DIN|EN|ASTM|ISO|IEC)\b.*(?:19|20)\d{2}',t)]
            entry = ('Gedruckte Kopfzeile: '+header[0]+'\n' if len(header)==1 else '') + 'Bruchformel aus PDF-Satz: ' + formula
            if not page.rotation:
                symbols = set(re.findall(r'[^\W\d_](?:_\w+)?', formula))
                defs = definitions(chars, lines, symbols, mid+1.4*size, size)
                if defs:
                    entry += '\nVariablen aus der zugehörigen Legende:\n' + '\n'.join(defs)
            result.append(entry)
            if len(result) >= 5:
                return result
    return result+inline


def colour(rgb):
    if not rgb or len(rgb) != 3:
        return ''
    h, s, v = colorsys.rgb_to_hsv(*rgb)
    if s < .32 or v < .28:
        return ''
    for limit, name in [(18,'rot'),(40,'orange'),(69,'gelb'),(168,'grün'),(199,'türkis'),
                        (255,'blau'),(286,'violett'),(337,'magenta'),(361,'rot')]:
        if h*360 < limit:
            return name


def series(path, matrix):
    # Intersect the actual path (also outlined/filled strokes) at uniform x.
    # Reject bars, wide bands, disconnected pieces and ambiguous branches.
    edges = []
    for item in path['items']:
        if item[0] == 'l':
            points = [v*matrix for v in item[1:]]
        elif item[0] == 'c':
            a,b,c,d = [v*matrix for v in item[1:]]
            points = [a*(1-t)**3 + b*(3*t*(1-t)**2) + c*(3*t*t*(1-t)) + d*t**3
                      for t in (i/20 for i in range(21))]
        else:
            return None
        edges.extend(zip(points, points[1:]))
    rect = path['rect']*matrix
    values = []
    for i in range(121):
        x = rect.x0 + rect.width * (.002 + .996*i/120)
        ys = [a.y + (x-a.x)*(b.y-a.y)/(b.x-a.x) for a,b in edges
              if min(a.x,b.x) <= x < max(a.x,b.x)]
        if not ys or max(ys)-min(ys) > .035*rect.width:
            return None
        values.append(median(ys))
    return values


def scale(ticks):
    # At least three tick labels, monotone levels and a close linear fit.
    if len(ticks) < 3 or len(ticks) > 30:
        return None
    ticks = sorted(ticks)
    low, high = ticks[0], ticks[-1]
    if high[0] - low[0] < 50 or high[1] == low[1]:
        return None
    factor = (high[1]-low[1])/(high[0]-low[0])
    if any((v-u)*factor <= 0 or y-x < 3 for (x,u),(y,v) in zip(ticks,ticks[1:])):
        return None
    if any(abs(low[1]+(x-low[0])*factor-v) > abs(high[1]-low[1])*.024 for x,v in ticks):
        return None
    return lambda x: low[1]+(x-low[0])*factor


def axes(lines, boxes, x0, x1):
    numbers = [(r, float(t.replace(',','.'))) for r,t in lines if re.fullmatch(r'-?\d{1,7}(?:[.,]\d{1,5})?',t)]
    w = x1-x0
    for base,num in numbers:
        if abs((base.x0+base.x1)/2-x0) > .05*w:
            continue
        xs = [((r.x0+r.x1)/2,v) for r,v in numbers if abs(r.y0-base.y0)<.4*base.height
              and x0-.05*w < (r.x0+r.x1)/2 < x1+.05*w]
        if not scale(xs) or abs(max(xs)[0]-x1)>.05*w:
            continue
        vertical = [(r,v) for r,v in numbers if x0-.15*w < r.x1 < x0 and r.y1 < base.y0]
        if not vertical:
            continue
        edge = max(r.x1 for r,v in vertical)
        ys = []
        for r,v in vertical:
            if abs(r.x1-edge) > r.height*.4:
                continue
            cy = (r.y0+r.y1)/2
            marks = [(b.y0+b.y1)/2 for b in boxes if b.height < 2 and b.x0 < x0 < b.x1
                     and b.width < .10*w and abs(b.y0-cy)<.35*r.height]
            ys.append((min(marks,key=lambda y:abs(y-cy)) if marks else cy,v))
        sy = scale(ys)
        if not sy or not 0 < base.y0-max(ys)[0] < .16*w:
            continue
        ymin, ymax = min(ys)[0], max(ys)[0]
        # A second y scale may apply to some paths. Never mix them.
        right = [(r,v) for r,v in numbers if x1 < r.x0 < x1+.13*w
                 and ymin-6 <= (r.y0+r.y1)/2 <= ymax+6]
        if len(right)>=3:
            continue
        names = [t for r,t in lines if r.y0 >= base.y1 and r.y0 < base.y1+.12*w
                 and x0 < r.x0 < x1 and len(t)<45 and re.search(r'[a-zA-Z]',t)]
        vertical_names = [t for r,t in lines if ymin-.14*w < r.y1 < ymin and
                          abs(r.x0-x0) < .2*w and re.search(r'[a-zA-Z]',t) and len(t)<45]
        rotated = [t for r,t in lines if x0-.18*w<r.x0<r.x1<x0 and ymin-5<r.y0<r.y1<ymax+5
                   and r.height>2*r.width and re.search('[a-zA-Z]',t)]
        if len(rotated)==1:
            vertical_names=rotated
        return min(xs)[1],max(xs)[1],sy,ymin,ymax, names,vertical_names


def arrows(paths, matrix, width):
    for path in paths:
        if not 3 <= len(path['items']) <= 28:
            continue
        edges = [(i[1]*matrix,i[2]*matrix) for i in path['items'] if i[0]=='l']
        if len(edges)<3:
            continue
        a,b = max(edges,key=lambda pair:abs(pair[0]-pair[1]))
        if abs(a-b) < .055*width:
            continue
        # The two short wings meet at the tip, not the shaft's other end.
        for start,end in ((a,b),(b,a)):
            sides = set()
            for u,v in edges:
                if abs(v-end)<abs(u-end):
                    u,v = v,u
                if abs(u-end)>5 or not 4 < abs(v-u) < min(36,.48*abs(a-b)):
                    continue
                dx,dy = end-start
                ex,ey = v-u
                cross = (dx*ey-dy*ex)/(abs(a-b)*abs(v-u))
                if dx*ex+dy*ey < 0 and .24 < abs(cross) < .85:
                    sides.add(cross>0)
            if len(sides)==2:
                yield start,end
                break


def diagrams(page, paths, lines):
    matrix = page.rotation_matrix
    boxes = [p['rect']*matrix for p in paths]
    candidates = []
    for path, rect in zip(paths, boxes):
        name = colour(path['fill'] or path['color'])
        if (name and rect.width >= .32*page.rect.width and rect.height > 4
                and 2 <= len(path['items']) <= 2500):
            candidates.append((name,path,rect))
    if not candidates or len(candidates)>10:
        return []
    x0 = median(r.x0 for _,_,r in candidates)
    x1 = median(r.x1 for _,_,r in candidates)
    span = x1-x0
    if any(max(abs(r.x0-x0),abs(r.x1-x1))>.02*span for _,_,r in candidates):
        return []
    axis = axes(lines,boxes,x0,x1)
    if not axis:
        return []
    lo,hi,sy,top,bottom,xnames,ynames = axis
    curves = {}
    for name,path,rect in candidates:
        ys = series(path, matrix)
        if not ys or name in curves or min(ys)<top-2 or max(ys)>bottom+2:
            return []
        curves[name] = ys
    links = {}
    for start,tip in arrows(paths,matrix,page.rect.width):
        if not x0 < tip.x < x1 or not top < tip.y < bottom:
            continue
        idx = round(120*(tip.x-x0)/span)
        scores = sorted((abs(ys[idx]-tip.y),key) for key,ys in curves.items())
        if scores[0][0]>max(4,.02*(bottom-top)) or (len(scores)>1 and scores[1][0]-scores[0][0]<5):
            continue
        nearby = [(r,t) for r,t in lines if r.x0-4 < start.x < r.x1+4 and
                  min(abs(r.y0-start.y),abs(r.y1-start.y)) < .07*span and re.search('[a-zA-Z]',t)]
        if len(nearby)==1:
            links[scores[0][1]]=nearby[0][1]
    def fmt(v):
        return '0' if abs(v)<1e-10 else f'{v:.3g}'.replace('.',',')
    def axis_label(names):
        return names[0] if len(names)==1 else 'Beschriftung unsicher'
    def sample(i,ys):
        return fmt(lo+(hi-lo)*i/120)+' → '+fmt(sy(ys[i]))
    unit = 'Einheit der y-Achse nicht ausgewiesen. Werte in Skalenteilen.' if not re.search(
        r'[/()%]|\[.+\]', axis_label(ynames)) else ''
    description = [f'Liniendiagramm aus PDF-Vektoren. x: {axis_label(xnames)} ({fmt(lo)} bis {fmt(hi)}), '
                   f'y: {axis_label(ynames)} ({fmt(sy(bottom))} bis {fmt(sy(top))}). '
                   'Alle Zahlen sind grafisch abgelesene Näherungen, keine exakten Messwerte. '
                   f'{unit} Wertepaare x → y. Farbe benennt den Strich, Stoffzuordnung nur mit Beschriftung.']
    for name,ys in curves.items():
        key = name
        if name in links:
            key += ' (Beschriftungspfeil „'+links[name]+'“)'
        peak = ys.index(min(ys))
        description.append(key+': '+', '.join(sample(i,ys) for i in range(0,121,10))+
                           '. Höchster abgetasteter Punkt: '+sample(peak,ys)+'.')
    # A model can infer an "average" between two inputs even when the path
    # clearly sits below both. Compare synchronized samples with a tolerance
    # for finite stroke width. Never compare across different vertical scales.
    if 2 <= len(curves) <= 5 and sy(top)>sy(bottom):
        tolerance = .012*(bottom-top)
        for key, ys in curves.items():
            for other, values in curves.items():
                deltas = [u-v for u,v in zip(ys,values)]
                if min(deltas) >= -tolerance and max(deltas)>2*tolerance:
                    close = [i for i,d in enumerate(deltas) if abs(d)<=tolerance]
                    line = f'Kurvenvergleich: {key} liegt unter {other}'
                    if close:
                        line += ' oder fast gleichauf'
                        first = 120
                        while first>0 and abs(deltas[first-1])<=tolerance:
                            first-=1
                        if first<108 and 120 in close:
                            line += ' (nahezu deckungsgleich ab x ≈ '+fmt(lo+(hi-lo)*first/120)+')'
                    description.append(line+' an den abgetasteten Stellen.')
    text = [t for r,t in lines if x0<r.x0<r.x1<x1 and top<r.y0<bottom and len(t)<50]
    if text:
        description.append('Beschriftungen im Diagramm: '+' / '.join(text[:10]))
    return ['\n'.join(description)]


def diagram_labels(page, paths, lines, body):
    # Recover layout when a parser retained only a heading. Report geometry
    # separately from interpretation. Do not equate arrow direction and causality.
    if len(body)>420 or len(lines)>85:
        return []
    w,h = page.rect.width,page.rect.height
    labels_in_page = [(r,t) for r,t in lines if .08*h<r.y0<.93*h and
                      re.search('[A-Za-zÄÖÜäöüß]{3}',t) and t not in body and len(t)<95]
    if not 4<=len(labels_in_page)<=55:
        return []
    detected = list(arrows(paths,page.rotation_matrix,w))
    if len(detected)<2:
        return []
    def pos(p):
        return f'{round(p.x/w*100)}/{round(p.y/h*100)}'
    def center(rect):
        return fitz.Point((rect.x0+rect.x1)/2,(rect.y0+rect.y1)/2)
    # Group vertically stacked labels belonging to one symbol. Derive a reading
    # order only where a long, horizontal arrow spans an entire row.
    items = []
    for r,t in sorted(labels_in_page, key=lambda a:a[0].y0):
        for i,(prev,old) in enumerate(items):
            if ((.90 < r.height/prev.height < 1.10 or prev.height > 1.9*r.height) and 0 <= r.y0-prev.y1 < r.height*.7 and
                    (abs(center(r).x-center(prev).x)<.023*w or abs(prev.x0-r.x0)<3)):
                items[i] = (prev | r, old.rstrip('-')+('' if old.endswith('-') else ' ')+t)
                break
        else:
            items.append((r,t))
    sequences = []
    for a,b in detected:
        if abs(a.x-b.x) < .35*w or abs(a.y-b.y) > .025*h:
            continue
        band = [(center(r).x,text) for r,text in items if abs(center(r).y-a.y)<.07*h and
                min(a.x,b.x)-.09*w < center(r).x < max(a.x,b.x)+.09*w]
        if len(band)>=3:
            ordered = sorted(band,reverse=b.x<a.x)
            sequences.append('Anordnung längs des Pfeils: '+' → '.join(text for _,text in ordered))

    return ['Schaubild aus PDF-Elementen. Positionen x/y in Prozent der Seite von links oben. '
            'Beschriftungen: '+'; '.join(f'{pos(center(r))} {t}' for r,t in items)+
            '. Pfeile (Start → Spitze): '+', '.join(f'{pos(a)} → {pos(b)}' for a,b in detected[:15])+'. '+'. '.join(sequences)]


def read_page(page, body, paths=None):
    if paths is None:
        paths = page.get_drawings()
    if len(paths)>4000:
        return {}
    lines = labels(page)
    if len(lines)>800:
        return {}
    data = {}
    for kind,reader in [('formula',fractions),('chart',diagrams),('layout',diagram_labels)]:
        try:
            if kind=='layout' and 'chart' in data:
                continue
            values = reader(page,paths,lines,body) if kind=='layout' else reader(page,paths,lines)
            if values:
                result = '\n'.join(values)
                if len(result)<=4500 and '\x00' not in result:
                    data[kind] = result
        except (ValueError,TypeError,RuntimeError,IndexError,ArithmeticError,KeyError,AttributeError) as exc:
            logging.getLogger('knowledge-hub').warning('PDF %s S. %s: %s',kind,page.number+1,type(exc).__name__)
    return data


def write_pages(conn, doc, entries):
    conn.execute('DELETE FROM pdf_evidence WHERE document_id=%s',(doc['id'],))
    rows = [(doc['id'],doc['sha256'],number,kind,text)
            for number, found in entries.items() for kind,text in found.items()]
    if rows:
        with conn.cursor() as cur:
            cur.executemany('INSERT INTO pdf_evidence(document_id,sha256,page,kind,body) VALUES(%s,%s,%s,%s,%s)',rows)
    return len(rows)


def backfill():
    from core import db,FILES
    with db(autocommit=True) as conn:
        docs = conn.execute("SELECT id,sha256 FROM documents WHERE status='ready' AND extension='pdf' ORDER BY id").fetchall()
        for doc in docs:
            original = (FILES/str(doc['id'])).read_bytes()
            if hashlib.sha256(original).hexdigest()!=doc['sha256']:
                raise ValueError('Originaldatei verändert')
            sections = conn.execute('SELECT sections FROM documents WHERE id=%s',(doc['id'],)).fetchone()
            if not sections:
                continue
            texts = defaultdict(str)
            for number,body in sections['sections']:
                texts[number] += body
            entries = {}
            with fitz.open(stream=original,filetype='pdf') as pdf:
                for page in pdf:
                    number = page.number+1
                    if number in texts:
                        entries[number] = read_page(page,texts[number])
            with conn.transaction():
                if conn.execute("SELECT 1 FROM documents WHERE id=%s AND sha256=%s AND status='ready' FOR UPDATE",
                                (doc['id'],doc['sha256'])).fetchone():
                    count = write_pages(conn,doc,entries)
                    print(str(doc['id'])[:8],len(entries),count,flush=True)


if __name__ == '__main__':
    backfill()
