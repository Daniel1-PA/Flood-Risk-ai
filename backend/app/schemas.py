# app/schemas.py
from typing import Literal
from pydantic import BaseModel

class AlertaItem(BaseModel):
    id: str
    distrito_id: str
    titulo: str
    descripcion: str
    severidad: Literal["Severa", "Moderada"]
    hace_minutos: int
    hora_cdt: str

class AlertasOut(BaseModel):
    total: int
    severas: int
    moderadas: int
    alertas: list[AlertaItem]
    fuente_disponible: bool
    simulado: bool