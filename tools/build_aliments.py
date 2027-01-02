# Génère data/aliments.json : [nom, kcal, protéines, glucides, lipides] pour 100 g, d'après la table Ciqual 2025 (Anses, CC BY 4.0).
# Fichiers à prendre sur https://zenodo.org/records/17550133, puis :
#   python3 tools/build_aliments.py "Table Ciqual 2025_ENG_2025_11_03.xlsx" alim_2025_11_03.xml
import json, re, sys, zipfile
import xml.etree.ElementTree as ET

NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
COLS = {'kcal': 'K', 'p': 'O', 'g': 'Q', 'l': 'R', 'fib': 'AA', 'alc': 'AD', 'pol': 'AB', 'org': 'AE'}
HEAD = {'K': 'Energy, Regulation EU No 1169 2011 (kcal', 'O': 'Protein (g', 'Q': 'Carbohydrate (g', 'R': 'Fat (g', 'AA': 'Fibres (g', 'AD': 'Alcohol (g', 'AB': 'Polyols (g', 'AE': 'Organic acids (g'}

def num(v):
    v = (v or '-').strip().replace(',', '.')
    if v == '-': return None                          # non mesuré : reste inconnu, jamais compté comme 0
    if v == 'traces' or v.startswith('<'): return 0    # sous le seuil de mesure
    return float(v)

def rows(path):
    z = zipfile.ZipFile(path)
    shared = [''.join(t.text or '' for t in s.iter(NS + 't')) for s in ET.fromstring(z.read('xl/sharedStrings.xml'))]
    for row in ET.fromstring(z.read('xl/worksheets/sheet1.xml')).find(NS + 'sheetData'):
        out = {}
        for c in row:
            v = c.find(NS + 'v')
            if v is not None:
                out[re.match('[A-Z]+', c.get('r'))[0]] = shared[int(v.text)] if c.get('t') == 's' else v.text
        yield out

it = rows(sys.argv[1])
head = {k: ' '.join(v.split()) for k, v in next(it).items()}
for col, start in HEAD.items():
    assert head[col].startswith(start), (col, head[col])   # colonnes déplacées dans une nouvelle version : on s'arrête
names = {a.find('alim_code').text.strip(): ' '.join(a.find('alim_nom_fr').text.split()) for a in ET.parse(sys.argv[2]).getroot()}

foods, skipped = [], 0
for r in rows(sys.argv[1]):
    if r.get('G') == 'alim_code': continue
    v = {k: num(r.get(c)) for k, c in COLS.items()}
    if v['kcal'] is None and None not in (v['p'], v['g'], v['l']):   # énergie absente : calcul réglementaire UE 1169/2011
        v['kcal'] = 4 * v['p'] + 4 * v['g'] + 9 * v['l'] + 2 * (v['fib'] or 0) + 7 * (v['alc'] or 0) + 2.4 * (v['pol'] or 0) + 3 * (v['org'] or 0)
    if v['kcal'] is None: skipped += 1; continue
    foods.append([names[r['G']], round(v['kcal'])] + [None if v[k] is None else round(v[k], 1) for k in 'pgl'])
foods.sort(key=lambda f: f[0])
json.dump(foods, open('data/aliments.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(foods), 'aliments écrits,', skipped, 'sans énergie écartés,', sum(None in f for f in foods), 'avec une macro inconnue')
