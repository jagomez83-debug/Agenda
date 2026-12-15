"""
Finanzas familiares (lado del programa en Python).

- Avisos de pagos fijos: los días que se eligieron antes del vencimiento (3, 1 y/o el día), a las 9:00 a.m.
- Alerta de presupuesto: cuando una categoría llega al 80% y cuando pasa del 100% del tope del mes.
- Texto de pagos para el resumen del domingo.

Replica la lógica de finanzas.js (vencimientos de pagos fijos).
"""
from __future__ import annotations

import calendar
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from agenda import ZONA, fecha_bonita

HORA_AVISO = 9  # 9:00 a.m.
MESES_FREC = {"mensual": 1, "bimestral": 2, "trimestral": 3, "semestral": 6, "anual": 12}


def dinero(n: float) -> str:
    return "$" + f"{round(n or 0):,}"


def vencimientos(c: dict, desde: str, hasta: str) -> list[str]:
    if not c.get("fechaInicio") or c.get("activo") is False:
        return []
    fin = c["hasta"] if c.get("hasta") and c["hasta"] < hasta else hasta
    if c.get("frecuencia") == "unico":
        return [c["fechaInicio"]] if desde <= c["fechaInicio"] <= fin else []
    try:
        n = max(1, round(float(c.get("cada") or 1)))
    except (TypeError, ValueError):
        n = 1
    if c.get("frecuencia") == "personalizado" and (c.get("unidad") or "mes") != "mes":
        paso_d = (7 if c.get("unidad") == "semana" else 1) * n
        s, out = date.fromisoformat(c["fechaInicio"]), []
        if c["fechaInicio"] < desde:
            s += timedelta(days=((date.fromisoformat(desde) - s).days // paso_d) * paso_d)
        for _ in range(3000):
            if s.isoformat() > fin:
                break
            if s.isoformat() >= desde:
                out.append(s.isoformat())
            s += timedelta(days=paso_d)
        return out
    paso = n if c.get("frecuencia") == "personalizado" else MESES_FREC.get(c.get("frecuencia") or "mensual", 1)
    b, d0 = date.fromisoformat(c["fechaInicio"]), date.fromisoformat(desde)
    meses = (d0.year - b.year) * 12 + d0.month - b.month
    out = []
    for i in range(max(0, meses // paso - 1), 2000):
        y, m = divmod(b.month - 1 + i * paso, 12)
        y, m = b.year + y, m + 1
        s = date(y, m, min(b.day, calendar.monthrange(y, m)[1])).isoformat()
        if s > fin:
            break
        if s >= desde:
            out.append(s)
    return out


def pagado(movs: list[dict], cid: str, vence: str) -> bool:
    return any(m.get("compromisoId") == cid and m.get("vence") == vence for m in movs)


@dataclass
class AvisoPago:
    clave: str
    titulo: str
    cuerpo: str


def avisos_pagos(compromisos: list[dict], movs: list[dict], familia: dict, ahora: datetime,
                 enviados: set[str], ventana_min: int = 90) -> list[AvisoPago]:
    """Pagos fijos cuyo aviso ya tocó (9:00 a.m. de N días antes) y no están pagados."""
    local = ahora.astimezone(ZONA)
    hoy = local.date()
    out = []
    for c in compromisos:
        for v in vencimientos(c, (hoy - timedelta(days=1)).isoformat(), (hoy + timedelta(days=8)).isoformat()):
            if pagado(movs, c["id"], v):
                continue
            for dias in c.get("avisos") if c.get("avisos") is not None else [3, 0]:
                d = date.fromisoformat(v) - timedelta(days=int(dias))
                cuando = datetime(d.year, d.month, d.day, HORA_AVISO, tzinfo=ZONA)
                clave = f"pago|{c['id']}|{v}|{dias}"
                if cuando <= ahora < cuando + timedelta(minutes=ventana_min) and clave not in enviados:
                    para = [familia[p]["nombre"] for p in c.get("para") or [] if p in familia
                            and familia[p]["nombre"].lower() not in c["nombre"].lower()]
                    titulo = f"💲 {c['nombre']}" + (f" ({', '.join(para)})" if para else "")
                    cuando_txt = "vence HOY" if int(dias) == 0 else f"vence {fecha_bonita(v, hoy).lower()} (en {dias} día{'s' if int(dias) != 1 else ''})"
                    cuerpo = f"{dinero(c.get('monto', 0))} · {cuando_txt}"
                    if c.get("notas"):
                        cuerpo += f"\n{c['notas']}"
                    out.append(AvisoPago(clave, titulo, cuerpo + "\nToca para abrir y marcarlo como pagado."))
    return out


def alertas_presupuesto(categorias: list[dict], movs: list[dict], ahora: datetime, enviados: set[str]) -> list[AvisoPago]:
    """Avisa una vez por mes cuando una categoría llega al 80% y al pasar el 100% de su tope."""
    local = ahora.astimezone(ZONA)
    mes = local.strftime("%Y-%m")
    out = []
    for c in categorias:
        tope = float(c.get("presupuesto") or 0)
        if (c.get("tipo") or "gasto") != "gasto" or tope <= 0:
            continue
        gastado = sum(float(m.get("monto") or 0) for m in movs
                      if m.get("tipo") != "ingreso" and m.get("categoria") == c["id"] and str(m.get("fecha", "")).startswith(mes))
        pct = gastado / tope * 100
        nivel = 100 if pct >= 100 else 80 if pct >= 80 else 0
        clave = f"presu|{c['id']}|{mes}|{nivel}"
        if not nivel or clave in enviados:
            continue
        if nivel == 100:
            titulo = f"⚠️ Se pasó el presupuesto de {c['nombre']}"
            cuerpo = f"Van {dinero(gastado)} de {dinero(tope)} este mes ({round(pct)}%)."
        else:
            titulo = f"🟠 {c['nombre']}: ya van {round(pct)}% del presupuesto"
            cuerpo = f"{dinero(gastado)} de {dinero(tope)} · quedan {dinero(tope - gastado)} para el mes."
        out.append(AvisoPago(clave, titulo, cuerpo))
    return out


def texto_semana(compromisos: list[dict], movs: list[dict], hoy: date) -> str:
    """Línea para el resumen del domingo: pagos fijos de los próximos 7 días."""
    desde, hasta = (hoy + timedelta(days=1)).isoformat(), (hoy + timedelta(days=7)).isoformat()
    pend = [(v, c) for c in compromisos for v in vencimientos(c, desde, hasta) if not pagado(movs, c["id"], v)]
    venc = [(v, c) for c in compromisos for v in vencimientos(c, (hoy - timedelta(days=31)).isoformat(), (hoy - timedelta(days=1)).isoformat())
            if not pagado(movs, c["id"], v) and not (c.get("desde") and v < c["desde"])]
    partes = []
    if pend:
        partes.append(f"💲 Pagos de la semana: {len(pend)} por {dinero(sum(c.get('monto', 0) for _, c in pend))}")
    if venc:
        partes.append(f"⚠️ {len(venc)} pago{'s' if len(venc) != 1 else ''} vencido{'s' if len(venc) != 1 else ''}")
    return " · ".join(partes)
