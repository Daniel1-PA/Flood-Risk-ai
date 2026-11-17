import pandas as pd
ANIO_COMPLETO = 2025   # 2026 es parcial: solo se usa para visualización

def cargar(ruta):
    df = pd.read_csv(ruta, dtype={"county_fips": str})
    df = df[~df["county_fips"].str.endswith("000")].copy()      # fuera filas a nivel estado
    df["fips"] = df["county_fips"].astype("int32")
    df["st"] = (df["fips"] // 1000).astype("int16")
    df["score"] = df["composite_risk_score"].astype("float32")
    df = df.drop(columns="state")                                # etiquetas inconsistentes (TX/TEXAS)
    return df.sort_values(["fips", "year"]).reset_index(drop=True)