# app/main.py
import asyncio, json, joblib
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.config import RUTA_ARTEFACTOS, RUTA_DISTRITOS,RUTA_CATALOGO
import pandas as pd
from app.routers import condados, resumen, alertas, mapa, pronostico, seguro
from app.ml.features import ANIO_COMPLETO




@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.art = await asyncio.to_thread(joblib.load, RUTA_ARTEFACTOS)
    app.state.distritos = json.loads(RUTA_DISTRITOS.read_text(encoding="utf-8"))
    cat = json.loads(RUTA_CATALOGO.read_text(encoding="utf-8"))
    app.state.catalogo = cat
    app.state.catalogo_idx = {c["fips"]: c for c in cat}
    yield


app = FastAPI(title="FloodRisk AI", version="1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173"],
                   allow_methods=["GET"], allow_headers=["*"])

for r in (condados, resumen, alertas, mapa, pronostico, seguro):
    app.include_router(r.router, prefix="/api/v1")

@app.get("/health")
async def health():
    return {"status": "ok"}


