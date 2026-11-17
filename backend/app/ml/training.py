# app/ml/training.py
import time
import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.metrics import accuracy_score, f1_score, mean_squared_error
from sklearn.model_selection import train_test_split

from app.config import RUTA_ARTEFACTOS, RUTA_CSV, SEED, UMBRAL_SEVERA
from app.ml.bundle import Artefactos
from app.ml.features import ANIO_COMPLETO, cargar
from app.ml.scoring import construir_referencias

DRIVERS = [
    "nfip_claim_count",
    "nfip_paid_loss_usd",
    "storm_event_count",
    "flood_related_event_count",
    "storm_total_damage_usd",
    "fema_declaration_count",
    "storm_injuries",
    "storm_deaths",
]
FEATS = ["year", "l1", "l2", "r3", "hm", "gap", "st"] + ["p_" + c for c in DRIVERS]
NA = -1.0

def crear_features(d: pd.DataFrame) -> pd.DataFrame:
    d = d.copy()
    g = d.groupby("fips")
    d["l1"], d["l2"] = g["score"].shift(1), g["score"].shift(2)
    d["r3"] = d["l1"].groupby(d["fips"]).rolling(3, min_periods=1).mean().reset_index(level=0, drop=True)
    n = g.cumcount()
    d["hm"] = (g["score"].cumsum() - d["score"]) / n.replace(0, np.nan)
    d["gap"] = d["year"] - g["year"].shift(1)
    for c in DRIVERS:
        d["p_" + c] = g[c].shift(1)
    return d

def tabla_siguiente_anio(d: pd.DataFrame):
    g = d.groupby("fips")
    u = g.tail(1).set_index("fips")
    X = pd.DataFrame({
        "year": u["year"] + 1,
        "l1": u["score"],
        "l2": u["l1"],
        "r3": (u["score"] + u["l1"].fillna(u["score"]) + u["l2"].fillna(u["l1"]).fillna(u["score"])) / 3,
        "hm": g["score"].mean(),
        "gap": 1,
        "st": u["st"],
    })
    for c in DRIVERS:
        X["p_" + c] = u[c]
    return X[FEATS], u

def _entrenar_modelos(Xtr, ytr, ctr):
    reg = RandomForestRegressor(
        n_estimators=150, max_depth=16, min_samples_leaf=10,
        max_features=0.5, max_samples=0.6, oob_score=True,
        n_jobs=-1, random_state=SEED
    ).fit(Xtr, ytr)
    resid = ytr - reg.oob_prediction_
    off = (float(np.quantile(resid, 0.10)), float(np.quantile(resid, 0.90)))

    clf = RandomForestClassifier(
        n_estimators=150, max_depth=14, min_samples_leaf=20,
        max_features="sqrt", max_samples=0.6, class_weight="balanced_subsample",
        n_jobs=-1, random_state=SEED
    ).fit(Xtr, ctr)
    return reg, clf, off

def entrenar_y_guardar():
    # Import local para evitar ciclo con inference.py
    from app.ml.inference import COLS_EVENTO, predecir

    print("[INFO] Cargando dataset y generando features...")
    df = cargar(RUTA_CSV)
    ref = construir_referencias(df)
    p95 = {c: float(df[c].quantile(0.95)) for c in COLS_EVENTO}

    feat = crear_features(df)
    base = feat[feat["year"] <= ANIO_COMPLETO]
    data = base.dropna(subset=["l1", "score"]).reset_index(drop=True)

    X = data[FEATS].astype("float32").fillna(NA)
    y = data["score"].to_numpy()
    clase = (y >= UMBRAL_SEVERA).astype(int)

    def evaluar(nombre, tr, te):
        t0 = time.perf_counter()
        reg, clf, _ = _entrenar_modelos(X.iloc[tr], y[tr], clase[tr])
        p, c = reg.predict(X.iloc[te]), clf.predict(X.iloc[te])
        m = {
            "particion": nombre,
            "filas_train": int(len(tr)),
            "filas_test": int(len(te)),
            "RMSE": round(float(np.sqrt(mean_squared_error(y[te], p))), 3),
            "F1_macro": round(float(f1_score(clase[te], c, average="macro")), 3),
            "Accuracy": round(float(accuracy_score(clase[te], c)), 3),
            "segundos_entrenamiento": round(time.perf_counter() - t0, 1),
        }
        print(f"  -> {nombre}: F1={m['F1_macro']} | RMSE={m['RMSE']}")
        return m

    idx = np.arange(len(data))
    tr_rand, te_rand = train_test_split(idx, test_size=0.2, random_state=SEED)
    c_temp = (data["year"] <= 2022).to_numpy()
    metricas = [
        evaluar("aleatoria_80_20", tr_rand, te_rand),
        evaluar("temporal_train<=2022", idx[c_temp], idx[~c_temp]),
    ]

    print("[INFO] Entrenando modelo final y precalculando pronósticos...")
    reg_final, clf_final, off_final = _entrenar_modelos(X, y, clase)
    xnext, ult = tabla_siguiente_anio(base)
    suma = base.groupby("fips")["score"].sum()
    n = base.groupby("fips").size()

    # Historial por condado
    hist = {}
    for fips, grp in base.groupby("fips"):
        g = grp.set_index("year")
        anios = list(range(int(g.index.min()), ANIO_COMPLETO + 1))
        s = g.reindex(anios)
        hist[int(fips)] = {
            "years": anios,
            "score": [None if pd.isna(v) else round(float(v), 1) for v in s["score"]],
            "flood_events": s["flood_related_event_count"].fillna(0).astype(int).tolist(),
            "claims": s["nfip_claim_count"].fillna(0).astype(int).tolist(),
            "paid_loss": s["nfip_paid_loss_usd"].fillna(0).round(0).astype(int).tolist(),
            "declaraciones": s["fema_declaration_count"].fillna(0).astype(int).tolist(),
            }

    art = Artefactos(
        reg=reg_final,
        clf=clf_final,
        off=off_final,
        ref=ref,
        p95=p95,
        ult=ult,
        xnext=xnext,
        suma=suma,
        n=n,
        metricas=metricas,
        pron_base={},
        hist=hist,
    )

    # Precalcular predicción base sin evento para todos los condados
    preds = predecir(ult.index.tolist(), art, evento=False)
    art.pron_base = {p["county_fips"]: p for p in preds}

    RUTA_ARTEFACTOS.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(art, RUTA_ARTEFACTOS, compress=3)
    print(f"[OK] Artefacto guardado en {RUTA_ARTEFACTOS}")

if __name__ == "__main__":
    entrenar_y_guardar()