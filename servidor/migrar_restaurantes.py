"""
Migración única (20 dic 2026): pasa a "Restaurantes" los gastos anteriores que
estaban en Otros/Extras y le pone nombre al registro de hoy.

    python migrar_restaurantes.py            # aplica
    python migrar_restaurantes.py --simular  # solo muestra

Es seguro correrlo más de una vez: lo que ya está cambiado no se vuelve a tocar.
"""
from __future__ import annotations

import sys
import unicodedata

from avisos import conectar

RESTAURANTES = ["ahumadero", "senor asadero", "amae"]  # confirmados por la familia


def normal(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", (s or "").lower()) if unicodedata.category(c) != "Mn").strip()


def main() -> None:
    simular = "--simular" in sys.argv
    db = conectar()
    ref_cat = db.collection("fin_categorias").document("restaurantes")
    if not ref_cat.get().exists and not simular:
        ref_cat.set({"nombre": "Restaurantes", "color": "#D85A30", "icono": "🍽️", "tipo": "gasto", "presupuesto": 0, "orden": 6.5})
        print("Categoría Restaurantes creada.")
    movidos = nombrados = 0
    for d in db.collection("fin_movs").stream():
        m = d.to_dict() or {}
        if m.get("tipo") == "ingreso":
            continue
        nota = normal(m.get("nota", ""))
        if m.get("categoria") in ("otros", "extras") and any(nota == r or nota.startswith(r + " ") or r in nota for r in RESTAURANTES):
            print(f"  → Restaurantes: {m.get('nota')} · {m.get('fecha')} · ${m.get('monto')}")
            if not simular:
                d.reference.update({"categoria": "restaurantes"})
            movidos += 1
        elif (m.get("categoria") == "restaurantes" and not nota and m.get("fecha") == "2026-12-20"
              and 1068 <= float(m.get("monto") or 0) <= 1070):
            print(f"  → Nombre 'La Cereza del Café': {m.get('fecha')} · ${m.get('monto')}")
            if not simular:
                d.reference.update({"nota": "La Cereza del Café"})
            nombrados += 1
    print(f"Listo: {movidos} pasados a Restaurantes · {nombrados} con nombre nuevo" + (" (simulado)" if simular else ""))


if __name__ == "__main__":
    main()
