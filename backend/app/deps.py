from fastapi import Request, HTTPException

def get_art(request: Request):
    return request.app.state.art

def get_condado(request: Request, fips: int) -> dict:
    """Valida que el condado esté habilitado. Toma `fips` del path."""
    c = request.app.state.catalogo_idx.get(fips)
    if not c:
        raise HTTPException(404, "Condado no habilitado en esta demo")
    return c