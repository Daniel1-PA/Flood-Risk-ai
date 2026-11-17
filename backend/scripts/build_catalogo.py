import sys, json, unicodedata
import pandas as pd
sys.path.append(".")
from app.config import RUTA_CSV, BASE
from app.ml.features import cargar, ANIO_COMPLETO

def norm(s: str) -> str:
    s = unicodedata.normalize("NFD", s.lower())
    return "".join(c for c in s if unicodedata.category(c) != "Mn")

def categoria(v: float) -> str:
    return "Bajo" if v < 40 else "Moderado" if v < 60 else "Alto" if v < 80 else "Muy alto"

cen = pd.read_csv(BASE / "data" / "national_county2020.txt", sep="|", dtype=str)
cen["fips"] = (cen["STATEFP"] + cen["COUNTYFP"]).astype(int)
nombres = cen.set_index("fips")[["COUNTYNAME", "STATE"]].to_dict("index")

df = cargar(RUTA_CSV)
completo = df[df["year"] <= ANIO_COMPLETO]
ultimo = completo.groupby("fips").tail(1).set_index("fips")

catalogo = []
for f, r in ultimo.iterrows():
    info = nombres.get(int(f))
    if not info:                       # territorios u otros sin nombre en el Census
        continue
    catalogo.append({
        "fips": int(f),
        "nombre": info["COUNTYNAME"],
        "estado": info["STATE"],
        "etiqueta": f'{info["COUNTYNAME"]}, {info["STATE"]}',
        "busqueda": norm(f'{info["COUNTYNAME"]} {info["STATE"]}'),
        "anio_dato": int(r["year"]),
        "score": round(float(r["score"]), 1),
        "categoria": categoria(float(r["score"])),
    })

catalogo.sort(key=lambda c: c["etiqueta"])
(BASE / "data" / "condados.json").write_text(json.dumps(catalogo, ensure_ascii=False), encoding="utf-8")
print(f"{len(catalogo)} condados en catálogo")