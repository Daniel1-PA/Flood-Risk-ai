# app/services/simulacion.py
from datetime import datetime, timedelta, timezone
import time
import numpy as np
from app.config import MAX_ALERTAS, VENTANA_SIM_MIN

SEVERIDADES = ["Severa", "Moderada", "Moderada"]  # 1 severa + 2 moderadas

def _rng(fips: int):
    bucket = int(time.time() // (VENTANA_SIM_MIN * 60))
    return np.random.default_rng(fips * 1_000_003 + bucket)

def alertas_simuladas(fips: int, distritos: list[dict], n: int) -> list[dict]:
    if not distritos:
        return []
    n = min(n, MAX_ALERTAS, len(distritos))
    rng = _rng(fips)

    # Prioriza los 3 distritos principales (Meyerland, Memorial, NO Houston) y completa si n > 3
    principales = list(range(min(3, len(distritos))))
    if n <= len(principales):
        elegidos = principales[:n]
    else:
        restantes = [i for i in range(len(distritos)) if i not in principales]
        extra = rng.choice(restantes, size=n - len(principales), replace=False).tolist()
        elegidos = principales + extra

    ahora_cdt = datetime.now(timezone(timedelta(hours=-5)))
    minutos_lista = sorted(rng.integers(15, 95, size=n).tolist())

    out = []
    for k, i in enumerate(elegidos):
        d = distritos[i]
        sev = SEVERIDADES[k] if k < len(SEVERIDADES) else "Moderada"
        mins = int(minutos_lista[k])
        hora_evento = (ahora_cdt - timedelta(minutes=mins)).strftime("%H:%M CDT")
        out.append({
            "id": f"{fips}-{d['id']}-{k}",
            "distrito_id": d["id"],
            "titulo": f"{d['bayou']} · {d['nombre']}",
            "descripcion": d["mensajes"][sev.lower()],
            "severidad": sev,
            "hora_cdt": hora_evento,
            "hace_minutos": mins,
        })
    return out

def score_distrito(fips: int, base: float, distrito_id: str, offset: float) -> int:
    rng = _rng(fips + hash(distrito_id) % 10_000)
    return int(np.clip(round(base + offset + rng.normal(0, 1.5)), 0, 100))

def pronostico_hidrologico_simulado(fips: int, bayou: str, prob_pct: float) -> dict:
    """Genera los datos de lluvia proyectada y narrativa para la barra inferior del dashboard."""
    rng = _rng(fips + len(bayou))
    lluvia_mm = int(np.clip(round(65 + prob_pct * 0.7 + rng.normal(0, 5)), 20, 220))
    var_pct = int(round((lluvia_mm - 89) / 89 * 100))
    signo = "+" if var_pct >= 0 else ""
    tendencia = "Se prevé que la exposición aumente" if var_pct > 0 else "Exposición estable dentro del rango estacional"
    return {
        "titulo_tendencia": tendencia,
        "lluvia_proyectada_mm": lluvia_mm,
        "variacion_lluvia_pct": var_pct,
        "resumen_hidrologico": (
            f"Se proyectan {lluvia_mm} mm de lluvia ({signo}{var_pct}% vs. el promedio estacional), "
            f"con suelos saturados cerca del bayou {bayou.replace(' Bayou', '')}."
        ),
    }