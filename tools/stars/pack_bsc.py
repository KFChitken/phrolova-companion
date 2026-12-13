# Packs the Yale Bright Star Catalogue (5th revised ed., Hoffleit & Warren 1991; public domain: NASA HEASARC's
# BSC5P, a US government work) into src/shared/brightStars.ts, for the roof terrace's night sky (src/shared/stars.ts).
#   python3 tools/stars/pack_bsc.py <catalogue.json> > src/shared/brightStars.ts
# The input is the catalogue as JSON, one object per star with "RA" ("00h 05m 09.9s"), "Dec" ("+45° 13′ 45″"),
# "V" (visual magnitude) and "K" (colour temperature, from B-V): bsc5-short.json of
# github.com/brettonw/YaleBrightStarCatalog (MIT licence), which converted the catalogue and worked out the "K". Each star becomes 6 bytes: right ascension and
# declination (J2000) as 16-bit fractions of the circle and of 180°, the magnitude as (V + 1.5) × 20, and the
# temperature as (K - 2000) / 100.
import base64, json, re, struct, sys

LIMIT = 6.5
stars = json.load(open(sys.argv[1], encoding="utf-8"))
out = bytearray()
n = 0
for s in stars:
    try:
        v = float(s["V"])
        h, m, sec = (float(x) for x in re.findall(r"[\d.]+", s["RA"]))
        sign = -1 if s["Dec"].strip().startswith("-") else 1
        dd, mm, ss = (float(x) for x in re.findall(r"[\d.]+", s["Dec"]))
    except (KeyError, ValueError):
        continue
    if v > LIMIT:
        continue
    ra = (h + m / 60 + sec / 3600) * 15
    dec = sign * (dd + mm / 60 + ss / 3600)
    k = float(s.get("K") or 6000)
    out += struct.pack("<HHBB", round(ra / 360 * 65535) % 65536, round((dec + 90) / 180 * 65535),
                       max(0, min(255, round((v + 1.5) * 20))), max(0, min(255, round((k - 2000) / 100))))
    n += 1
b64 = base64.b64encode(bytes(out)).decode()
print("// The stars you can see with your eyes (to magnitude %.1f): %d of the Yale Bright Star Catalogue, 5th revised" % (LIMIT, n))
print("// ed. (Hoffleit & Warren 1991; public domain, NASA HEASARC BSC5P), as github.com/brettonw/YaleBrightStarCatalog")
print("// converted it (MIT licence; its colour temperatures). Made by tools/stars/pack_bsc.py: 6 bytes a star (right")
print("// ascension, declination, magnitude, colour temperature), read by stars.ts's brightStars().")
print("// prettier-ignore")
print("export const BRIGHT_STARS =")
for i in range(0, len(b64), 116):
    print(f'    "{b64[i:i + 116]}"' + (" +" if i + 116 < len(b64) else ";"))
