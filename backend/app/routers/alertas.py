# app/routers/alertas.py
from typing import Annotated, Literal
from fastapi import APIRouter, Depends, Path, Query, Request, HTTPException
from app.config import MAX_ALERTAS
from app.deps import get_art
from app.schemas import AlertasOut
from app.services.simulacion import alertas_simuladas

router = APIRouter(tags=["alertas"])

FipsPath = Annotated[int, Path(ge=1001, le=56045, description="FIPS de 4-5 dígitos")]

@router.get("/condados/{fips}/alertas", response_model=AlertasOut)
async def alertas(
    request: Request,
    fips: FipsPath,
    n: Annotated[int, Query(ge=1, le=MAX_ALERTAS)] = 3,
    severidad: Literal["Severa", "Moderada", "todas"] = "todas",
    art=Depends(get_art),
):
    if fips not in art.pron_base:
        raise HTTPException(404, "Condado no encontrado")
    lista = alertas_simuladas(fips, request.app.state.distritos, n)
    if severidad != "todas":
        lista = [a for a in lista if a["severidad"] == severidad]
    return {
        "total": len(lista),
        "severas": sum(a["severidad"] == "Severa" for a in lista),
        "moderadas": sum(a["severidad"] == "Moderada" for a in lista),
        "alertas": lista,
        "simulado": True,
    }