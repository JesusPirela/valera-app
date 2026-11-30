# Cruce: ningun nombre ni telefono real puede quedar visible en las capturas.
import json, re, glob, os, sys
USADAS = set()
for h in ['manual-publico.html','brochure.html']:
    for m in re.findall(r'caps-[a-z-]+/([a-z0-9-]+)\.jpg', open(h,encoding='utf-8').read()):
        USADAS.add(m)
m=json.load(open('mascara.json',encoding='utf-8'))
nombres=[n for n in m['nombres'] if len(n.strip())>=2]
tels=set(re.sub(r'\D','',t) for t in m['tels'])
completos=[n for n in nombres if ' ' in n.strip()]
sueltos=set(n.strip() for n in nombres if ' ' not in n.strip())
re_comp=re.compile(r'(?<![^\W\d_])(' + '|'.join(sorted(map(re.escape,completos),key=len,reverse=True)) + r')(?![^\W\d_])')
malas=0
for f in sorted(glob.glob('caps-pub/*.txt')):
    base=os.path.basename(f)[:-4]
    t=open(f,encoding='utf-8').read()
    hall=set(re_comp.findall(t))
    for linea in t.split('\n'):
        if linea.strip() in sueltos: hall.add(linea.strip())
    digs=set(d for d in re.findall(r'\d[\d\s\-().+]{8,}\d', t) if re.sub(r'\D','',d) in tels)
    marca = 'EN USO ' if base in USADAS else 'sin usar'
    if hall or digs:
        if base in USADAS: malas+=1
        print(marca, base, '| nombres:', sorted(hall)[:6], '| tels:', sorted(digs)[:3])
print('--- capturas EN USO con fuga:', malas, '| capturas en uso:', len(USADAS))
sys.exit(1 if malas else 0)
