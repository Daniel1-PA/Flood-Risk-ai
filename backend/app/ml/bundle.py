# app/ml/bundle.py
from dataclasses import dataclass
import pandas as pd

@dataclass
class Artefactos:
    reg: object                 # RandomForestRegressor
    clf: object                 # RandomForestClassifier
    off: tuple                  # (offset_lo, offset_hi)
    ref: dict                   # REF para percentiles
    p95: dict
    ult: pd.DataFrame           # último año por condado (ULT)
    xnext: pd.DataFrame         # features año siguiente (XNEXT)
    suma: pd.Series
    n: pd.Series
    metricas: list
    # --- precalculado en entrenamiento ---
    pron_base: dict             # fips -> dict de predicción sin evento
    hist: dict                  # fips -> {"years":[...], "score":[...], "flood_events":[...]}
    version: str = "v1"