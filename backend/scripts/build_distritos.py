# scripts/build_distritos.py   ->   python scripts/build_distritos.py 48201 48113 12086
#   pip install geopandas pyogrio
import sys, json, re, unicodedata
import numpy as np
import geopandas as gpd
from shapely.geometry import box, mapping
sys.path.append(".")
from app.config import DIR_DISTRITOS

URL_COND  = "https://www2.census.gov/geo/tiger/GENZ2020/shp/cb_2020_us_county_500k.zip"
URL_PLACE = "https://www2.census.gov/geo/tiger/GENZ2020/shp/cb_2020_{st}_place_500k.zip"
URL_AGUA  = "https://www2.census.gov/geo/tiger/TIGER2020/LINEARWATER/tl_2020_{f}_linearwater.zip"
M = 5070  # CRS en metros

def slug(s):
    s = unicodedata.normalize("NFD", s.lower())
    return re.sub(r"[^a-z0-9]+", "-", "".join(c for c in s if unicodedata.category(c) != "Mn")).strip("-")

def generar(fips: int, maximo: int = 12) -> list[dict]:
    f = f"{fips:05d}"
    cond = gpd.read_file(URL_COND)
    cond = cond[cond["GEOID"] == f].to_crs(M)
    if cond.empty:
        raise SystemExit(f"{f} no está en el shapefile")
    geom = cond.geometry.iloc[0]

    lugares = gpd.read_file(URL_PLACE.format(st=f[:2])).to_crs(M)
    lugares = lugares[lugares.intersects(geom)].copy()
    lugares["geometry"] = lugares.intersection(geom)
    lugares = lugares[~lugares.is_empty].copy()
    lugares["area"] = lugares.area
    lugares = lugares.sort_values("area", ascending=False).head(maximo)
    zonas = list(zip(lugares["NAME"], lugares.geometry))

    if len(zonas) < 3:   # condados rurales sin ciudades: cuatro cuadrantes
        x0, y0, x1, y1 = geom.bounds; xm, ym = (x0 + x1) / 2, (y0 + y1) / 2
        for nom, b in {"Sector Noroeste": box(x0, ym, xm, y1), "Sector Noreste": box(xm, ym, x1, y1),
                       "Sector Suroeste": box(x0, y0, xm, ym), "Sector Sureste": box(xm, y0, x1, ym)}.items():
            g = b.intersection(geom)
            if not g.is_empty:
                zonas.append((nom, g))

    try:
        agua = gpd.read_file(URL_AGUA.format(f=f)).to_crs(M)
        agua = agua[agua["FULLNAME"].notna()].reset_index(drop=True)
    except Exception:
        agua = gpd.GeoDataFrame({"FULLNAME": []}, geometry=[], crs=M)

    out = []
    for nombre, g in zonas:
        pt = g.representative_point()
        if len(agua):
            dist = agua.distance(pt); i = dist.idxmin()
            rio, km = agua.loc[i, "FULLNAME"], float(dist.loc[i]) / 1000
        else:
            rio, km = "cuerpo de agua local", 20.0
        g_ll = gpd.GeoSeries([g.simplify(150)], crs=M).to_crs(4326).iloc[0]
        c_ll = gpd.GeoSeries([pt], crs=M).to_crs(4326).iloc[0]
        out.append({
            "id": slug(nombre), "nombre": nombre, "bayou": rio,
            "offset": int(np.clip(round(8 - km * 1.5), -18, 8)),     # heurística: más cerca del agua, más riesgo
            "centroide": [round(c_ll.x, 4), round(c_ll.y, 4)],
            "geometria": mapping(g_ll),
            "factores": [f"Proximidad a {rio}", "Superficie urbanizada"] if km < 5
                        else ["Escurrimiento urbano", "Drenaje local"],
            "mensajes": {"severa": f"Nivel crítico en {rio}",
                         "moderada": f"Aviso de lluvias intensas cerca de {rio}"},
        })
    return out

if __name__ == "__main__":
    DIR_DISTRITOS.mkdir(parents=True, exist_ok=True)
    for arg in sys.argv[1:]:
        datos = generar(int(arg))
        (DIR_DISTRITOS / f"distritos_{int(arg)}.json").write_text(
    json.dumps(datos, ensure_ascii=False), encoding="utf-8"
)