# app/routers/mapa.py
from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException, Path, Query
from app.deps import get_condado
from app.services.distritos import cargar_distritos
from app.services.simulacion import categoria, score_distrito

router = APIRouter(tags=["mapa"])

FipsPath = Annotated[int, Path(ge=1001, le=78030)]


@router.get("/condados/{fips}/distritos")
async def listar_distritos(
    fips: FipsPath,
    limit: Annotated[int, Query(ge=1, le=50)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    cat: dict = Depends(get_condado),          # valida que el condado esté habilitado
):
    lista = cargar_distritos(fips)
    if not lista:
        raise HTTPException(404, "Este condado aún no tiene catálogo de distritos")

    features = []
    for d in lista[offset:offset + limit]:
        sc = score_distrito(fips, cat["score"], d["id"], d.get("offset", 0))
        features.append({
            "type": "Feature",
            "id": d["id"],
            "properties": {
                "id": d["id"],
                "nombre": d["nombre"],
                "bayou": d["bayou"],
                "score": sc,
                "categoria": categoria(sc),
                "factores": d.get("factores", []),
            },
            "geometry": d["geometria"],
        })

    return {
        "type": "FeatureCollection",
        "fips": fips,
        "total": len(lista),
        "limit": limit,
        "offset": offset,
        "simulado": True,
        "features": features,
    }


@router.get("/condados/{fips}/distritos/{distrito_id}")
async def detalle_distrito(
    fips: FipsPath,
    distrito_id: Annotated[str, Path(min_length=1, max_length=40, pattern=r"^[a-z0-9-]+$")],
    cat: dict = Depends(get_condado),
):
    distrito = next((d for d in cargar_distritos(fips) if d["id"] == distrito_id), None)
    if not distrito:
        raise HTTPException(404, "Distrito no encontrado")

    sc = score_distrito(fips, cat["score"], distrito["id"], distrito.get("offset", 0))
    return {
        "fips": fips,
        "id": distrito["id"],
        "nombre": distrito["nombre"],
        "bayou": distrito["bayou"],
        "score": sc,
        "categoria": categoria(sc),
        "centroide": distrito["centroide"],
        "factores": distrito.get("factores", []),
        "simulado": True,
    }