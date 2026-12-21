# Draws the app icons as PNG files with no image library: a dark tile, three rising bars and a gold dot.
# usage: python3 make-icons.py <out dir>
import struct, sys, zlib
out = sys.argv[1]
BG, BAR, DOT = (17, 24, 39), (100, 155, 226), (231, 191, 87)

def rrect(x, y, x0, y0, x1, y1, r):
    if x < x0 or x > x1 or y < y0 or y > y1: return False
    cx = min(max(x, x0 + r), x1 - r); cy = min(max(y, y0 + r), y1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r

def sample(u, v, tile_r, scale):
    # u, v in 0..1 over the whole image; the drawing sits in a centred square of side `scale`
    if tile_r is not None and not rrect(u, v, 0, 0, 1, 1, tile_r): return None
    x = (u - 0.5) / scale + 0.5; y = (v - 0.5) / scale + 0.5
    for i, (h, col) in enumerate(((0.20, BAR), (0.34, BAR), (0.50, BAR))):
        x0 = 0.215 + i * 0.205
        if rrect(x, y, x0, 0.80 - h, x0 + 0.16, 0.80, 0.035): return col
    if (x - 0.705) ** 2 + (y - 0.185) ** 2 <= 0.062 ** 2: return DOT
    return BG

def png(path, n, tile_r, scale, alpha):
    ss = 3; rows = []
    for j in range(n):
        row = bytearray([0])
        for i in range(n):
            acc = [0, 0, 0]; cov = 0
            for b in range(ss):
                for a in range(ss):
                    c = sample((i + (a + 0.5) / ss) / n, (j + (b + 0.5) / ss) / n, tile_r, scale)
                    if c is not None:
                        cov += 1; acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2]
            if cov: px = [round(acc[k] / cov) for k in range(3)]
            else: px = [0, 0, 0]
            row += bytes(px + [round(255 * cov / (ss * ss))]) if alpha else bytes(px)
        rows.append(bytes(row))
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', n, n, 8, 6 if alpha else 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(b''.join(rows), 9)) + chunk(b'IEND', b'')
    open(path, 'wb').write(data); print(path, n, len(data), 'bytes')

png(out + '/icon-192.png', 192, 0.18, 1.0, True)            # rounded tile, clear corners
png(out + '/icon-512.png', 512, 0.18, 1.0, True)
png(out + '/icon-maskable-512.png', 512, None, 0.72, False)  # full square; the drawing kept inside the safe zone
png(out + '/apple-touch-icon.png', 180, None, 0.86, False)   # iOS rounds the corners itself and wants no clear pixels
