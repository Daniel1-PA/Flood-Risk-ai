# app/ml/scoring.py
import numpy as np
import pandas as pd

PESOS = {
    "claim": 0.30,
    "dano": 0.25,
    "frecuencia": 0.20,
    "humano": 0.15,
    "declaracion": 0.10,
}

def metricas_base(d):
    return {
        "claim": d["nfip_paid_loss_usd"],
        "dano": d["storm_total_damage_usd"],
        "frecuencia": d["nfip_claim_count"] + d["storm_event_count"],
        "humano": d["storm_injuries"] + 10 * d["storm_deaths"],
        "declaracion": d["fema_declaration_count"],
    }

def construir_referencias(df: pd.DataFrame) -> dict:
    df_limpio = df.fillna(0)
    return {
        k: np.sort(v.to_numpy(dtype="float64"))
        for k, v in metricas_base(df_limpio).items()
    }

def percentil(k: str, v, ref: dict):
    """Percentil empírico por búsqueda binaria (empates: promedio izq/der)."""
    r = ref[k]
    v = np.asarray(v, dtype="float64")
    izq = np.searchsorted(r, v, "left")
    der = np.searchsorted(r, v, "right")
    return (izq + der + 1) / 2 / len(r) * 100

def calcular_score(d, ref: dict):
    d_fillna = d.fillna(0) if isinstance(d, pd.DataFrame) else d
    return sum(
        PESOS[k] * percentil(k, v, ref)
        for k, v in metricas_base(d_fillna).items()
    )