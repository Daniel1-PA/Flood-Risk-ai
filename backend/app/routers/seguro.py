# app/routers/seguro.py
from typing import Literal
from fastapi import APIRouter, Query

router = APIRouter(tags=["seguro"])

PLANES = {
    "Bajo": {
        "poliza": "Cobertura básica de contenido",
        "descripcion": "Protección opcional recomendada para bienes muebles ante lluvias atípicas.",
        "bullets": [
            "El riesgo histórico del sector es bajo.",
            "El seguro residencial estándar suele excluir las inundaciones.",
        ],
    },
    "Moderado": {
        "poliza": "Póliza NFIP edificio + contenido",
        "descripcion": "Cobertura equilibrada para propiedades en zonas de transición hídrica.",
        "bullets": [
            "Recomendada si la propiedad cuenta con hipoteca federal.",
            "El seguro residencial estándar suele excluir las inundaciones.",
        ],
    },
    "Alto": {
        "poliza": "Póliza estándar de inundación del NFIP",
        "descripcion": "Considera cobertura de edificio y contenido para una propiedad residencial.",
        "bullets": [
            "Las inundaciones recurrentes del bayou aumentan la exposición local.",
            "El seguro residencial estándar suele excluir las inundaciones.",
        ],
    },
    "Muy alto": {
        "poliza": "NFIP + póliza excedente privada",
        "descripcion": "Cobertura máxima recomendada por alta recurrencia de desbordamientos.",
        "bullets": [
            "Exposición severa ante tormentas estacionarias y crecidas rápidas.",
            "El seguro residencial estándar suele excluir las inundaciones.",
        ],
    },
}

@router.get("/seguro")
async def plan(
    categoria: Literal["Bajo", "Moderado", "Alto", "Muy alto"] = Query(...),
    bayou: str | None = Query(None),
):
    data = PLANES[categoria].copy()
    bullets = list(data["bullets"])
    if bayou and categoria == "Alto":
        bullets[0] = f"Las inundaciones recurrentes del bayou {bayou.replace(' Bayou', '')} aumentan la exposición local."
    return {
        "categoria": categoria,
        "poliza": data["poliza"],
        "descripcion": data["descripcion"],
        "bullets": bullets,
        "disclaimer": "Ejemplo educativo, no es asesoría de seguros ni una cotización. La elegibilidad, los límites y los periodos de espera pueden variar; consulte a un profesional de seguros autorizado.",
        "ilustrativo": True,
    }