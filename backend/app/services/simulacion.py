import time, zlib
from datetime import datetime
from zoneinfo import ZoneInfo
import numpy as np
from app.config import MAX_ALERTAS, VENTANA_SIM_MIN

_ZONAS = {
    "America/New_York": "CT DE DC FL GA IN KY ME MD MA MI NH NJ NY NC OH PA RI SC VT VA WV",
    "America/Chicago": "AL AR IL IA KS LA MN MS MO NE ND OK SD TN TX WI",
    "America/Denver": "CO ID MT NM UT WY",
    "America/Phoenix": "AZ",
    "America/Los_Angeles": "CA NV OR WA",
    "America/Anchorage": "AK",
    "Pacific/Honolulu": "HI",
    "America/Puerto_Rico": "PR VI",
}
TZ_ESTADO = {e: z for z, es in _ZONAS.items() for e in es.split()}   # aproximado: hay condados en otra zona

def _bucket() -> int:
    return int(time.time() // (VENTANA_SIM_MIN * 60))

def _rng(fips: int, extra: str = ""):
    semilla = zlib.crc32(f"{fips}|{extra}|{_bucket()}".encode())
    return np.random.default_rng(semilla)

def categoria(v: float) -> str:
    return "Bajo" if v < 40 else "Moderado" if v < 60 else "Alto" if v < 80 else "Muy alto"

def score_distrito(fips: int, base: float, distrito_id: str, offset: float) -> int:
    rng = _rng(fips, distrito_id)
    return int(np.clip(round(base + offset + rng.normal(0, 1.5)), 0, 100))

def alertas_simuladas(fips: int, distritos: list[dict], n: int, base: float,
                      estado: str, severas: int | None = None) -> list[dict]:
    n = min(n, MAX_ALERTAS, len(distritos))
    if n <= 0:
        return []
    rng = _rng(fips, "alertas")

    # distritos con más riesgo tienen más probabilidad de alertar
    scores = np.array([score_distrito(fips, base, d["id"], d["offset"]) for d in distritos], dtype=float)
    pesos = (scores / 100) ** 2 + 0.01
    elegidos = rng.choice(len(distritos), size=n, replace=False, p=pesos / pesos.sum())

    # nº de severas aleatorio, pero más probable en condados de riesgo alto
    if severas is None:
        p_sev = float(np.clip((base - 30) / 120, 0.05, 0.5))
        severas = int(rng.binomial(n, p_sev))
    severas = min(severas, n)

    # las severas van a los distritos con mayor score
    orden = sorted(elegidos.tolist(), key=lambda i: -scores[i])
    sev_por_idx = {i: ("Severa" if k < severas else "Moderada") for k, i in enumerate(orden)}

    tz = ZoneInfo(TZ_ESTADO.get(estado, "America/Chicago"))
    inicio_ventana = _bucket() * VENTANA_SIM_MIN * 60          # el evento queda anclado a la ventana
    minutos = sorted(rng.integers(5, 95, size=n).tolist())
    ahora = time.time()

    out = []
    for k, i in enumerate(elegidos.tolist()):
        d, sev = distritos[i], sev_por_idx[i]
        ts = inicio_ventana - minutos[k] * 60
        out.append({
            "id": f"{fips}-{d['id']}",
            "distrito_id": d["id"],
            "titulo": f"{d['bayou']} · {d['nombre']}",
            "descripcion": d["mensajes"][sev.lower()],
            "severidad": sev,
            "hora_local": datetime.fromtimestamp(ts, tz).strftime("%H:%M %Z"),
            "hace_minutos": int((ahora - ts) // 60),
        })
    out.sort(key=lambda a: (a["severidad"] != "Severa", a["hace_minutos"]))
    return out

def pronostico_hidrologico_simulado(fips: int, bayou: str, prob_pct: float) -> dict:
    rng = _rng(fips, bayou)
    lluvia_mm = int(np.clip(round(65 + prob_pct * 0.7 + rng.normal(0, 5)), 20, 220))
    var_pct = int(round((lluvia_mm - 89) / 89 * 100))
    signo = "+" if var_pct >= 0 else ""
    return {
        "titulo_tendencia": "Se prevé que la exposición aumente" if var_pct > 0
                            else "Exposición estable dentro del rango estacional",
        "lluvia_proyectada_mm": lluvia_mm,
        "variacion_lluvia_pct": var_pct,
        "resumen_hidrologico": (f"Se proyectan {lluvia_mm} mm de lluvia ({signo}{var_pct}% vs. el promedio "
                                f"estacional), con suelos saturados cerca del bayou {bayou.replace(' Bayou', '')}."),
    }