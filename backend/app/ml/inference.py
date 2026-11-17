# app/ml/inference.py
import time
import numpy as np
import pandas as pd
from app.ml.bundle import Artefactos
from app.ml.scoring import calcular_score
from app.ml.training import DRIVERS, FEATS, NA

COLS_EVENTO = [
    "nfip_claim_count",
    "nfip_paid_loss_usd",
    "storm_event_count",
    "flood_related_event_count",
    "storm_total_damage_usd",
    "fema_declaration_count",
]

def categoria(v: float) -> str:
    if v < 40:
        return "Bajo"
    if v < 60:
        return "Moderado"
    if v < 80:
        return "Alto"
    return "Muy alto"

def aplicar_evento(fips: int, intensidad: float, art: Artefactos):
    u = art.ult.loc[fips].copy()
    for c in COLS_EVENTO:
        u[c] = u[c] + intensidad * max(art.p95[c] - u[c], 0)

    sim = float(calcular_score(u, art.ref))
    Xs = art.xnext.loc[fips].copy()
    for c in DRIVERS:
        Xs["p_" + c] = u[c]

    Xs["l1"] = sim
    a = u["score"]
    l1 = u["l1"] if pd.notna(u["l1"]) else a
    Xs["r3"] = (sim + a + l1) / 3
    Xs["hm"] = (art.suma[fips] - art.ult.loc[fips, "score"] + sim) / art.n[fips]
    return Xs, sim

def predecir(fips_list, art: Artefactos, evento: bool = False, intensidad: float = 0.7) -> list[dict]:
    t = time.perf_counter()
    fips_list = list(fips_list)
    ult = art.ult.loc[fips_list]

    if evento:
        pares = [aplicar_evento(f, intensidad, art) for f in fips_list]
        Xp = pd.DataFrame([p[0] for p in pares])[FEATS]
        sim = np.array([p[1] for p in pares])
    else:
        Xp = art.xnext.loc[fips_list][FEATS]
        sim = ult["score"].to_numpy()

    Xa = Xp.astype("float32").fillna(NA).to_numpy()

    pred = np.clip(art.reg.predict(Xa), 0, 100)
    lo = np.clip(pred + art.off[0], 0, 100)
    hi = np.clip(pred + art.off[1], 0, 100)
    idx_clase_1 = list(art.clf.classes_).index(1)
    prob = art.clf.predict_proba(Xa)[:, idx_clase_1] * 100
    sd = np.stack([t_.predict(Xa) for t_ in art.reg.estimators_]).std(axis=0)
    conf = np.clip(100 * (1 - 2.56 * sd / 30), 0, 100)
    ms = (time.perf_counter() - t) * 1000 / max(len(fips_list), 1)

    out = []
    for i, f in enumerate(fips_list):
        last = float(ult["score"].iloc[i])
        out.append({
            "county_fips": int(f),
            "anio_pronostico": int(Xp["year"].iloc[i]),
            "indice_riesgo_actual": round(float(sim[i])),
            "indice_riesgo_pronosticado": round(float(pred[i])),
            "rango_80pct": [round(float(lo[i])), round(float(hi[i]))],
            "categoria_severidad": categoria(pred[i]),
            "alertas_activas_count": int(evento),
            "probabilidad_inundacion_pct": round(float(prob[i]), 1),
            "confianza_modelo_pct": round(float(conf[i]), 1),
            "tendencia_anual_pct": round((float(pred[i]) - last) / last * 100, 1) if last else 0.0,
            "tiempo_procesamiento_ms": round(ms, 2),
        })
    return out