# Dessine l'icône (barre chargée de disques de plus en plus grands) et l'écrit en PNG, sans bibliothèque externe.
import struct, zlib

BG = (17, 20, 24)

# rectangles arrondis, du fond vers l'avant, sur une grille de 512 : (x, y, largeur, hauteur, rayon, couleur)
SHAPES = [
    (56, 240, 400, 32, 16, (142, 153, 168)),    # barre
    (104, 196, 56, 120, 18, (31, 111, 214)),    # disques
    (174, 160, 56, 192, 18, (64, 156, 255)),
    (244, 122, 56, 268, 18, (166, 208, 255)),
    (314, 84, 56, 344, 18, (255, 122, 26)),
]

def color(x, y):
    for x0, y0, w, h, r, c in reversed(SHAPES):
        cx, cy = min(max(x, x0 + r), x0 + w - r), min(max(y, y0 + r), y0 + h - r)
        if x0 <= x <= x0 + w and y0 <= y <= y0 + h and (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
            return c
    return BG

def render(size, aa=3):
    rows = []
    for py in range(size):
        row = bytearray([0])  # filtre PNG "aucun"
        for px in range(size):
            dots = [color((px + (i + .5) / aa) * 512 / size, (py + (j + .5) / aa) * 512 / size)
                    for i in range(aa) for j in range(aa)]
            row += bytes(round(sum(d[k] for d in dots) / len(dots)) for k in range(3))
        rows.append(bytes(row))
    return b''.join(rows)

def png(size, path):
    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    raw = render(size)
    data = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
    open(path, 'wb').write(data)
    print(path, len(data), 'octets')

png(180, 'icons/disques-180.png')
png(192, 'icons/disques-192.png')
png(512, 'icons/disques-512.png')
