// ============================================================
//  Finanzas familiares — pagos fijos, gastos, ingresos (opcional),
//  presupuesto y gráficas por día / semana / mes / año.
//  Colecciones: fin_categorias, fin_compromisos, fin_movs
// ============================================================

let C = null;                 // contexto que pasa app.js (db, funciones, ayudas)
let categorias = [];          // {id, nombre, color, icono, tipo: gasto|ingreso, presupuesto, orden}
let compromisos = [];         // pagos fijos
let movs = [];                // gastos e ingresos (los pagos de compromisos también son gastos)
let sembrado = false;

const est = { tab: "resumen", periodo: "mes", ref: null, catMov: "todas" };
const abiertos = new Set();

export const CATS_FIN = [
  ["colegiaturas", "Colegiaturas", "#378ADD", "🎓", "gasto"],
  ["inscripciones", "Inscripciones", "#185FA5", "📝", "gasto"],
  ["servicios", "Servicios (luz, agua, gas, internet)", "#7F77DD", "💡", "gasto"],
  ["super", "Súper", "#1D9E75", "🛒", "gasto"],
  ["costco", "Costco", "#639922", "📦", "gasto"],
  ["sams", "Sam's", "#3B6D11", "🏬", "gasto"],
  ["gasolina", "Gasolina", "#BA7517", "⛽", "gasto"],
  ["restaurantes", "Restaurantes", "#D85A30", "🍽️", "gasto"],
  ["creditos", "Tarjetas y créditos", "#A32D2D", "💳", "gasto"],
  ["seguros", "Seguros", "#5F5E5A", "🛡️", "gasto"],
  ["salud", "Salud", "#E24B4A", "🩺", "gasto"],
  ["extras", "Extras", "#D4537E", "✨", "gasto"],
  ["otros", "Otros", "#888780", "•", "gasto"],
  ["sueldo", "Sueldo", "#0F6E56", "💼", "ingreso"],
  ["otros_ingresos", "Otros ingresos", "#1D9E75", "💰", "ingreso"]
];
const RAPIDOS_GASTO = ["super", "costco", "sams", "gasolina", "restaurantes", "extras"];
const PLANTILLAS = [
  ["Colegiatura", "colegiaturas", "mensual"], ["Inscripción", "inscripciones", "anual"],
  ["Luz", "servicios", "bimestral"], ["Agua", "servicios", "mensual"], ["Gas", "servicios", "mensual"],
  ["Internet", "servicios", "mensual"], ["Teléfono / celular", "servicios", "mensual"], ["Predial", "servicios", "anual"],
  ["Seguro de auto", "seguros", "anual"], ["Seguro de gastos médicos", "seguros", "anual"],
  ["Tarjeta de crédito", "creditos", "mensual"], ["Crédito / hipoteca", "creditos", "mensual"]
];
export const FRECUENCIAS = { mensual: "Cada mes", bimestral: "Cada 2 meses", trimestral: "Cada 3 meses",
  semestral: "Cada 6 meses", anual: "Cada año", unico: "Una sola vez", personalizado: "⚙ Personalizado" };
const MESES_FREC = { mensual: 1, bimestral: 2, trimestral: 3, semestral: 6, anual: 12 };
const METODOS = ["Efectivo", "Tarjeta", "Transferencia"];
const AVISOS = [[3, "3 días antes"], [1, "1 día antes"], [0, "El día"]];

const dinero = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
const dinero2 = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", minimumFractionDigits: 2 });
export const $$ = (n) => dinero.format(Math.round(n || 0));
const num = (v) => { const n = Number(String(v ?? "").replace(/[^0-9.]/g, "")); return isFinite(n) ? Math.round(n * 100) / 100 : 0; };

// ---------- Inicio y datos ----------
export function iniciar(ctx) { C = ctx; if (!est.ref) est.ref = C.hoy(); }

export function suscribir() {
  const { db, fs } = C;
  const escuchar = (col, fn) => fs.onSnapshot(fs.collection(db, col), (snap) => {
    fn(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    C.renderPronto();
  }, (e) => console.error("finanzas", col, e));
  return [
    escuchar("fin_categorias", (a) => {
      categorias = a.sort((x, y) => (x.orden ?? 99) - (y.orden ?? 99));
      if (!a.length && !sembrado) sembrar();
      else if (a.length && !sembrado) agregarFaltantes(a);
    }),
    escuchar("fin_compromisos", (a) => (compromisos = a)),
    escuchar("fin_movs", (a) => (movs = a))
  ];
}

// Categorías nuevas de la app (ej. Restaurantes) que aún no existen en su cuenta
function agregarFaltantes(actuales) {
  sembrado = true;
  const ids = new Set(actuales.map((c) => c.id));
  const faltan = CATS_FIN.map((c, i) => [c, i]).filter(([[id]]) => !ids.has(id));
  if (!faltan.length) return;
  const { db, fs } = C;
  const b = fs.writeBatch(db);
  faltan.forEach(([[id, nombre, color, icono, tipo], i]) =>
    b.set(fs.doc(db, "fin_categorias", id), { nombre, color, icono, tipo, presupuesto: 0, orden: i - 0.5 }, { merge: true }));
  b.commit().catch(C.fallo);
}

function sembrar() {
  sembrado = true;
  const { db, fs } = C;
  const b = fs.writeBatch(db);
  CATS_FIN.forEach(([id, nombre, color, icono, tipo], i) =>
    b.set(fs.doc(db, "fin_categorias", id), { nombre, color, icono, tipo, presupuesto: 0, orden: i }, { merge: true }));
  b.commit().catch(C.fallo);
}

const cat = (id) => categorias.find((c) => c.id === id) || { id, nombre: "Otros", color: "#888780", icono: "•", tipo: "gasto" };
const catsDe = (tipo) => categorias.filter((c) => (c.tipo || "gasto") === tipo);

// ---------- Fechas y periodos ----------
export function vencimientos(c, desde, hasta) {
  if (!c.fechaInicio || c.activo === false) return [];
  const fin = c.hasta && c.hasta < hasta ? c.hasta : hasta;
  if (c.frecuencia === "unico") return c.fechaInicio >= desde && c.fechaInicio <= fin ? [c.fechaInicio] : [];
  const n = Math.max(1, Math.round(Number(c.cada) || 1));
  // Personalizado cada N días o semanas
  if (c.frecuencia === "personalizado" && (c.unidad || "mes") !== "mes") {
    const pasoDias = (c.unidad === "semana" ? 7 : 1) * n, out = [];
    let s = c.fechaInicio;
    if (s < desde) s = C.addDias(s, Math.floor(Math.round((C.fparse(desde) - C.fparse(s)) / 86400000) / pasoDias) * pasoDias);
    for (let i = 0; i < 3000 && s <= fin; i++) { if (s >= desde) out.push(s); s = C.addDias(s, pasoDias); }
    return out;
  }
  const paso = c.frecuencia === "personalizado" ? n : MESES_FREC[c.frecuencia] || 1;
  const b = C.fparse(c.fechaInicio), dia = b.getDate(), d0 = C.fparse(desde);
  const meses = (d0.getFullYear() - b.getFullYear()) * 12 + d0.getMonth() - b.getMonth();
  const out = [];
  for (let i = Math.max(0, Math.floor(meses / paso) - 1); i < 2000; i++) {
    const m = new Date(b.getFullYear(), b.getMonth() + i * paso, 1);
    m.setDate(Math.min(dia, new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()));
    const s = C.fstr(m);
    if (s > fin) break;
    if (s >= desde) out.push(s);
  }
  return out;
}

export function textoFrecuencia(c) {
  if (c.frecuencia !== "personalizado") return FRECUENCIAS[c.frecuencia] || "";
  const n = Math.max(1, Number(c.cada) || 1);
  const [uno, varios] = { dia: ["día", "días"], semana: ["semana", "semanas"], mes: ["mes", "meses"] }[c.unidad || "mes"];
  return n === 1 ? `Cada ${uno}` : `Cada ${n} ${varios}`;
}

function rangoPeriodo(p = est.periodo, ref = est.ref) {
  const d = C.fparse(ref);
  if (p === "dia") return [ref, ref];
  if (p === "semana") { const ini = C.addDias(ref, -((d.getDay() + 6) % 7)); return [ini, C.addDias(ini, 6)]; }
  if (p === "mes") return [C.fstr(new Date(d.getFullYear(), d.getMonth(), 1)), C.fstr(new Date(d.getFullYear(), d.getMonth() + 1, 0))];
  return [`${d.getFullYear()}-01-01`, `${d.getFullYear()}-12-31`];
}
function moverRef(n) {
  const d = C.fparse(est.ref);
  if (est.periodo === "dia") est.ref = C.addDias(est.ref, n);
  else if (est.periodo === "semana") est.ref = C.addDias(est.ref, 7 * n);
  else if (est.periodo === "mes") est.ref = C.fstr(new Date(d.getFullYear(), d.getMonth() + n, 1));
  else est.ref = C.fstr(new Date(d.getFullYear() + n, 0, 1));
}
function tituloPeriodo() {
  const t = tituloPeriodoCrudo();
  return t.charAt(0).toUpperCase() + t.slice(1);
}
function tituloPeriodoCrudo() {
  const [a, b] = rangoPeriodo(), d = C.fparse(a);
  if (est.periodo === "dia") return C.fechaLarga(a);
  if (est.periodo === "semana") return `${C.fechaBonita(a)} – ${C.fechaBonita(b)}`;
  if (est.periodo === "mes") return `${C.MESES[d.getMonth()]} ${d.getFullYear()}`;
  return String(d.getFullYear());
}
const diasMes = (s) => { const d = C.fparse(s); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); };

// ---------- Cálculos ----------
const enRango = (a, b) => (m) => m.fecha >= a && m.fecha <= b;
const sumar = (arr) => arr.reduce((s, m) => s + (Number(m.monto) || 0), 0);
const pagoDe = (cid, vence) => movs.find((m) => m.compromisoId === cid && m.vence === vence);

// Pagos fijos con su estado entre dos fechas
export function pagosEntre(desde, hasta) {
  const h = C.hoy(), out = [];
  for (const c of compromisos) {
    for (const v of vencimientos(c, desde, hasta)) {
      const pago = pagoDe(c.id, v);
      if (!pago && c.desde && v < c.desde) continue; // antes de darlo de alta: no cuenta como vencido
      const estado = pago ? "pagado" : v < h ? "vencido" : v <= C.addDias(h, 3) ? "pronto" : "normal";
      out.push({ c, vence: v, pago, estado });
    }
  }
  return out.sort((x, y) => x.vence.localeCompare(y.vence));
}

function presupuestoPeriodo(catId) {
  const mensual = catId ? Number(cat(catId).presupuesto) || 0 : catsDe("gasto").reduce((s, c) => s + (Number(c.presupuesto) || 0), 0);
  const [a] = rangoPeriodo();
  if (est.periodo === "mes") return mensual;
  if (est.periodo === "anio") return mensual * 12;
  if (est.periodo === "semana") return (mensual * 7) / diasMes(a);
  return mensual / diasMes(a);
}

// Gasto de las categorías que sí tienen presupuesto (para comparar peras con peras)
function gastoConTope(gastos) {
  const con = new Set(catsDe("gasto").filter((c) => Number(c.presupuesto) > 0).map((c) => c.id));
  return sumar(gastos.filter((m) => con.has(m.categoria)));
}

// ---------- Piezas visuales ----------
const chip = (attr, val, texto, activo, color) =>
  `<button type="button" class="chip ${activo ? "activo" : ""}" ${attr}="${C.esc(val)}">${color ? `<span class="punto" style="background:${C.esc(color)}"></span>` : ""}${C.esc(texto)}</button>`;

function barra(pct, color) {
  const p = Math.max(0, Math.min(100, pct));
  const c = pct >= 100 ? "#A32D2D" : pct >= 80 ? "#BA7517" : color || "var(--ok)";
  return `<div class="fin-barra"><i style="width:${p}%;background:${c}"></i></div>`;
}

function grafTendencia(gastos) {
  const [a, b] = rangoPeriodo();
  let datos = [];
  if (est.periodo === "anio") {
    const y = a.slice(0, 4);
    datos = C.MESES.map((n, i) => {
      const p = `${y}-${String(i + 1).padStart(2, "0")}`;
      return { e: n.slice(0, 1).toUpperCase(), v: sumar(gastos.filter((m) => m.fecha.startsWith(p))), t: `${n}`, hoy: C.hoy().startsWith(p) };
    });
  } else if (est.periodo === "mes" || est.periodo === "semana") {
    for (let f = a; f <= b; f = C.addDias(f, 1)) {
      const d = C.fparse(f);
      const e = est.periodo === "semana" ? C.DIAS[d.getDay()] : (d.getDate() === 1 || d.getDate() % 5 === 0 ? String(d.getDate()) : "");
      datos.push({ e, v: sumar(gastos.filter((m) => m.fecha === f)), t: C.fechaBonita(f), hoy: f === C.hoy() });
    }
  } else return "";
  const max = Math.max(1, ...datos.map((d) => d.v));
  const titulo = est.periodo === "anio" ? "Gasto por mes" : "Gasto por día";
  return `<p class="fin-sub">${titulo}</p><div class="fin-tend ${datos.length > 12 ? "denso" : ""}">` + datos.map((d) =>
    `<div class="fb ${d.hoy ? "hoy" : ""}" title="${C.esc(d.t)}: ${$$(d.v)}"><i style="height:${Math.round((d.v / max) * 100)}%"></i><span>${C.esc(d.e)}</span></div>`).join("") +
    `</div><p class="fin-nota">Máximo: ${$$(max)} · toca una barra para ver el monto</p>`;
}

function grafCategorias(gastos) {
  const por = {};
  gastos.forEach((m) => (por[m.categoria] = (por[m.categoria] || 0) + (Number(m.monto) || 0)));
  const filas = Object.entries(por).sort((x, y) => y[1] - x[1]);
  if (!filas.length) return `<p class="vacio">Sin gastos en este periodo.</p>`;
  const max = Math.max(...filas.map((f) => f[1]));
  return `<p class="fin-sub">Por categoría</p><div class="fin-cats">` + filas.map(([id, v]) => {
    const c = cat(id), pres = presupuestoPeriodo(id);
    const marca = pres && pres <= max ? `<b class="tope" style="left:${(pres / max) * 100}%" title="Presupuesto ${$$(pres)}"></b>` : "";
    const ancho = (v / max) * 100;
    const color = pres && v > pres ? "#A32D2D" : c.color;
    return `<button class="fin-cat" data-fin-vercat="${C.esc(id)}"><span class="n">${C.esc(c.icono || "")} ${C.esc(c.nombre)}</span>
      <span class="b"><i style="width:${ancho}%;background:${C.esc(color)}"></i>${marca}</span>
      <span class="v">${$$(v)}${pres ? `<small>${Math.round((v / pres) * 100)}%</small>` : ""}</span></button>`;
  }).join("") + `</div>`;
}

function filaPago(p, conBoton = true) {
  const color = { pagado: "var(--ok)", vencido: "#A32D2D", pronto: "#BA7517", normal: "var(--texto2)" }[p.estado];
  const h = C.hoy();
  const cuando = p.estado === "pagado" ? `Pagado ${C.fechaBonita(p.pago.fecha).toLowerCase()}`
    : p.vence === h ? "Vence hoy" : p.vence < h ? `Venció ${C.fechaBonita(p.vence).toLowerCase()}` : `Vence ${C.fechaBonita(p.vence).toLowerCase()}`;
  const para = (p.c.para || []).map(C.fam).filter(Boolean).map((f) => f.nombre)
    .filter((n) => !p.c.nombre.toLowerCase().includes(n.toLowerCase())).join(", ");
  return `<div class="fin-pago ${p.estado}">
    <span class="punto" style="background:${color}"></span>
    <button class="txt" data-fin-editcomp="${p.c.id}"><span>${C.esc(p.c.nombre)}${para ? ` · <small>${C.esc(para)}</small>` : ""}</span>
      <small style="color:${color}">${p.estado === "pagado" ? "✓ " : ""}${cuando}</small></button>
    <span class="monto">${$$(p.pago ? p.pago.monto : p.c.monto)}</span>
    ${conBoton ? (p.estado === "pagado"
      ? `<button class="btn chico" data-fin-deshacer="${p.pago.id}">Deshacer</button>`
      : `<button class="btn chico primario" data-fin-pagar="${p.c.id}|${p.vence}">Pagar</button>`) : ""}
  </div>`;
}

function filaMov(m) {
  const c = cat(m.categoria), ing = m.tipo === "ingreso";
  const sub = [C.fechaBonita(m.fecha), m.quien ? C.nombreDe(m.quien) : "", m.metodo || ""].filter(Boolean).join(" · ");
  return `<button class="fin-mov" data-fin-editmov="${m.id}">
    <span class="ico" style="background:${C.esc(c.color)}22;color:${C.esc(c.color)}">${C.esc(c.icono || "•")}</span>
    <span class="txt"><span>${C.esc(m.nota || c.nombre)}</span><small>${C.esc(c.nombre)}${m.compromisoId ? " · pago fijo" : ""} · ${C.esc(sub)}</small></span>
    <span class="monto ${ing ? "ing" : ""}">${ing ? "+" : ""}${$$(m.monto)}</span></button>`;
}

// ---------- Vista principal ----------
export function vista() {
  const tabs = [["resumen", "Resumen"], ["pagos", "Pagos fijos"], ["movs", "Movimientos"], ["rest", "🍽️ Restaurantes"], ["presu", "Presupuesto"]];
  let html = `<div class="chips">${tabs.map(([k, t]) => chip("data-fin-tab", k, t, est.tab === k)).join("")}</div>`;
  if (est.tab === "resumen" || est.tab === "movs" || est.tab === "rest") {
    html += `<div class="fin-periodo"><div class="seg">${[["dia", "Día"], ["semana", "Semana"], ["mes", "Mes"], ["anio", "Año"]]
      .map(([k, t]) => `<button class="${est.periodo === k ? "activo" : ""}" data-fin-periodo="${k}">${t}</button>`).join("")}</div>
      <div class="nav-per"><button class="btn chico" data-fin-mover="-1">‹</button><b>${C.esc(tituloPeriodo())}</b><button class="btn chico" data-fin-mover="1">›</button></div></div>`;
  }
  if (est.tab === "resumen") html += vistaResumen();
  else if (est.tab === "pagos") html += vistaPagos();
  else if (est.tab === "movs") html += vistaMovs();
  else if (est.tab === "rest") html += vistaRestaurantes();
  else html += vistaPresupuesto();
  html += `<div style="height:64px"></div><button class="fin-fab" data-fin-nuevo="gasto" aria-label="Registrar gasto">＋ Gasto</button>`;
  return html;
}

function vistaResumen() {
  const [a, b] = rangoPeriodo();
  const delPer = movs.filter(enRango(a, b));
  const gastos = delPer.filter((m) => m.tipo !== "ingreso");
  const ingresos = delPer.filter((m) => m.tipo === "ingreso");
  const gastado = sumar(gastos), pres = presupuestoPeriodo(), conTope = gastoConTope(gastos);
  const h = C.hoy();
  const pendientes = pagosEntre(a, b).filter((p) => p.estado !== "pagado");
  const vencidos = pagosEntre(C.addDias(h, -120), h).filter((p) => p.estado === "vencido");
  const porPagar = sumar(pendientes.map((p) => ({ monto: p.c.monto })));
  let html = `<div class="fin-cifras">
    <div class="fin-cifra"><small>Gastado</small><b>${$$(gastado)}</b><small>${pres ? `${$$(conTope)} de ${$$(pres)} presupuestado` : `<button class="link" data-fin-tab="presu">Poner presupuesto</button>`}</small></div>
    <div class="fin-cifra"><small>Pagos fijos por pagar</small><b style="color:#BA7517">${$$(porPagar)}</b><small>${pendientes.length} pago${pendientes.length === 1 ? "" : "s"}${vencidos.length ? ` · <span style="color:#A32D2D">${vencidos.length} vencido${vencidos.length === 1 ? "" : "s"}</span>` : ""}</small></div>
  </div>`;
  if (ingresos.length) {
    const ing = sumar(ingresos), disp = ing - gastado - porPagar;
    html += `<div class="fin-cifras"><div class="fin-cifra"><small>Ingresos</small><b style="color:var(--ok)">${$$(ing)}</b></div>
      <div class="fin-cifra"><small>Disponible</small><b style="color:${disp < 0 ? "#A32D2D" : "var(--ok)"}">${$$(disp)}</b><small>ingresos − gastos − por pagar</small></div></div>`;
  }
  if (pres) html += barra((conTope / pres) * 100) + `<p class="fin-nota">${Math.round((conTope / pres) * 100)}% de lo presupuestado en el periodo (solo categorías con tope)</p>`;

  if (vencidos.length) html += `<p class="seccion" style="color:#A32D2D">Vencidos</p><div class="caja">${vencidos.map((p) => filaPago(p)).join("")}</div>`;
  const prox = pagosEntre(h, C.addDias(h, 30)).filter((p) => p.estado !== "pagado").slice(0, 6);
  html += `<p class="seccion">Próximos pagos (30 días)</p><div class="caja">${prox.length ? prox.map((p) => filaPago(p)).join("")
    : `<p class="vacio">${compromisos.length ? "Nada por pagar en los próximos 30 días." : "Aún no hay pagos fijos."} <button class="link" data-fin-nuevocomp="1">Agregar pago fijo</button></p>`}</div>`;

  html += `<div class="caja">${grafCategorias(gastos)}</div>`;
  const t = grafTendencia(gastos);
  if (t) html += `<div class="caja">${t}</div>`;
  const ult = delPer.slice().sort((x, y) => (y.fecha + (y.creadoMs || 0)).localeCompare(x.fecha + (x.creadoMs || 0))).slice(0, 8);
  html += `<p class="seccion">Movimientos del periodo</p><div class="caja">${ult.length ? ult.map(filaMov).join("") : `<p class="vacio">Sin movimientos.</p>`}
    ${delPer.length > 8 ? `<button class="btn grande" data-fin-tab="movs">Ver los ${delPer.length}</button>` : ""}</div>`;
  if (!ingresos.length) html += `<p class="fin-nota" style="text-align:center">¿Quieres ver cuánto queda disponible? <button class="link" data-fin-nuevo="ingreso">Registrar un ingreso</button> (opcional)</p>`;
  return html;
}

function vistaPagos() {
  const h = C.hoy(), d = C.fparse(h);
  const finMes = C.fstr(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  const vencidos = pagosEntre(C.addDias(h, -120), h).filter((p) => p.estado === "vencido");
  const mes = pagosEntre(C.fstr(new Date(d.getFullYear(), d.getMonth(), 1)), finMes);
  const sig = pagosEntre(C.addDias(finMes, 1), C.addDias(finMes, 62)).filter((p) => p.estado !== "pagado");
  const totalMes = sumar(mes.map((p) => ({ monto: p.pago ? p.pago.monto : p.c.monto })));
  const pagadoMes = sumar(mes.filter((p) => p.pago).map((p) => p.pago));
  let html = `<button class="btn primario grande" data-fin-nuevocomp="1" style="margin-bottom:10px">＋ Agregar pago fijo</button>`;
  if (!compromisos.length) return html + `<p class="vacio">Da de alta colegiaturas, inscripciones, luz, agua, internet, tarjetas… Te avisaremos 3 días antes y el día del pago.</p>`;
  if (mes.length) html += `<div class="caja"><p class="fin-sub" style="margin-top:0">Este mes: ${$$(pagadoMes)} pagado de ${$$(totalMes)}</p>${barra(totalMes ? (pagadoMes / totalMes) * 100 : 0, "var(--ok)")}</div>`;
  if (vencidos.length) html += `<p class="seccion" style="color:#A32D2D">Vencidos</p><div class="caja">${vencidos.map((p) => filaPago(p)).join("")}</div>`;
  const mesSinVencidos = mes.filter((p) => p.estado !== "vencido");
  html += `<p class="seccion">${C.MESES[d.getMonth()]}</p><div class="caja">${mesSinVencidos.length ? mesSinVencidos.map((p) => filaPago(p)).join("") : `<p class="vacio">Nada más este mes.</p>`}</div>`;
  if (sig.length) html += `<p class="seccion">Siguientes 2 meses</p><div class="caja">${sig.map((p) => filaPago(p, false)).join("")}</div>`;
  html += `<p class="seccion">Todos los pagos fijos</p><div class="caja">` + compromisos.slice().sort((x, y) => x.nombre.localeCompare(y.nombre)).map((c) =>
    `<button class="fin-mov" data-fin-editcomp="${c.id}"><span class="ico" style="background:${C.esc(cat(c.categoria).color)}22;color:${C.esc(cat(c.categoria).color)}">${C.esc(cat(c.categoria).icono || "•")}</span>
     <span class="txt"><span>${C.esc(c.nombre)}${c.activo === false ? " (pausado)" : ""}</span><small>${C.esc(textoFrecuencia(c))} · ${c.frecuencia === "personalizado" && c.unidad !== "mes" ? `desde ${C.fechaBonita(c.fechaInicio).toLowerCase()}` : `día ${C.fparse(c.fechaInicio).getDate()}`}</small></span>
     <span class="monto">${$$(c.monto)}</span></button>`).join("") + `</div>`;
  return html;
}

function vistaMovs() {
  const [a, b] = rangoPeriodo();
  const delPer = movs.filter(enRango(a, b));
  const usadas = [...new Set(delPer.map((m) => m.categoria))];
  const lista = delPer.filter((m) => est.catMov === "todas" || m.categoria === est.catMov)
    .sort((x, y) => (y.fecha + (y.creadoMs || 0)).localeCompare(x.fecha + (x.creadoMs || 0)));
  const g = sumar(lista.filter((m) => m.tipo !== "ingreso")), i = sumar(lista.filter((m) => m.tipo === "ingreso"));
  let html = `<div class="chips">${chip("data-fin-catmov", "todas", "Todas", est.catMov === "todas")}${usadas.map((id) => chip("data-fin-catmov", id, cat(id).nombre, est.catMov === id, cat(id).color)).join("")}</div>`;
  html += `<p class="fin-nota">Gastos: <b>${$$(g)}</b>${i ? ` · Ingresos: <b style="color:var(--ok)">${$$(i)}</b>` : ""} · ${lista.length} movimiento${lista.length === 1 ? "" : "s"}</p>`;
  html += `<div class="caja">${lista.length ? lista.map(filaMov).join("") : `<p class="vacio">Sin movimientos en este periodo.</p>`}</div>`;
  html += `<div class="fila-btns"><button class="btn" data-fin-nuevo="ingreso">＋ Ingreso</button><button class="btn" data-fin-exportar="1">⬇ Descargar para Excel</button></div>`;
  return html;
}

function vistaPresupuesto() {
  const h = C.hoy(), d = C.fparse(h);
  const ini = C.fstr(new Date(d.getFullYear(), d.getMonth(), 1)), fin = C.fstr(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  const gastosMes = movs.filter(enRango(ini, fin)).filter((m) => m.tipo !== "ingreso");
  const total = catsDe("gasto").reduce((s, c) => s + (Number(c.presupuesto) || 0), 0);
  const gTotal = gastoConTope(gastosMes);
  let html = `<div class="caja"><p class="fin-sub" style="margin-top:0">Presupuesto de ${C.MESES[d.getMonth()]}: ${$$(gTotal)} de ${$$(total)}</p>${total ? barra((gTotal / total) * 100) : `<p class="vacio">Escribe el tope mensual de cada categoría. Te avisamos al llegar al 80% y al pasarte del 100%.</p>`}</div>`;
  html += `<div class="caja">` + catsDe("gasto").map((c) => {
    const g = sumar(gastosMes.filter((m) => m.categoria === c.id)), p = Number(c.presupuesto) || 0;
    return `<div class="fin-presu"><div class="fila"><input type="color" value="${C.esc(c.color)}" data-fin-catcolor="${c.id}" aria-label="Color">
      <span class="n">${C.esc(c.icono || "")} ${C.esc(c.nombre)}</span>
      <label class="tope">$<input inputmode="numeric" value="${p || ""}" placeholder="Sin tope" data-fin-presu="${c.id}" aria-label="Presupuesto mensual"></label></div>
      ${p ? barra((g / p) * 100, c.color) + `<small>${$$(g)} de ${$$(p)} · ${Math.round((g / p) * 100)}%</small>` : g ? `<small>${$$(g)} este mes</small>` : ""}</div>`;
  }).join("") + `<form class="agregar-fila" data-fin-form="cat" style="margin:10px 0 0"><input name="nombre" placeholder="Nueva categoría (ej. Mascotas)" required><button class="btn">Agregar</button></form></div>`;
  html += `<p class="seccion">Categorías de ingreso</p><div class="caja">` + catsDe("ingreso").map((c) =>
    `<div class="fin-presu"><div class="fila"><span class="n">${C.esc(c.icono || "")} ${C.esc(c.nombre)}</span></div></div>`).join("") +
    `<form class="agregar-fila" data-fin-form="catingreso" style="margin:10px 0 0"><input name="nombre" placeholder="Nueva (ej. Renta, bonos)" required><button class="btn">Agregar</button></form></div>`;
  return html;
}

// ---------- Restaurantes: visitas y consumo ----------
const claveLugar = (t) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const esRest = (m) => m.tipo !== "ingreso" && m.categoria === "restaurantes";

// Agrupa movimientos por lugar (nota): visitas, total, promedio, última visita
function agruparLugares(lista) {
  const g = new Map();
  for (const m of lista) {
    const k = claveLugar(m.nota) || "__sin";
    const e = g.get(k) || { nombre: m.nota || "Sin nombre", visitas: 0, total: 0, ultima: "" };
    e.visitas++; e.total += Number(m.monto) || 0;
    if (m.fecha >= e.ultima) { e.ultima = m.fecha; if (m.nota) e.nombre = m.nota; }
    g.set(k, e);
  }
  return [...g.values()].sort((a, b) => b.total - a.total || b.visitas - a.visitas);
}

// Lugares más usados en una categoría (para los botones al registrar)
function lugaresFrecuentes(catId, max = 8) {
  const desde = C.addDias(C.hoy(), -365);
  return agruparLugares(movs.filter((m) => m.categoria === catId && m.nota && m.fecha >= desde))
    .sort((a, b) => b.visitas - a.visitas || b.ultima.localeCompare(a.ultima)).slice(0, max).map((e) => e.nombre);
}

function vistaRestaurantes() {
  const [a, b] = rangoPeriodo();
  const delPer = movs.filter(enRango(a, b)).filter(esRest);
  const total = sumar(delPer), visitas = delPer.length;
  const lugares = agruparLugares(delPer);
  let html = `<div class="fin-cifras fin-cifras3">
    <div class="fin-cifra"><small>Consumo</small><b>${$$(total)}</b></div>
    <div class="fin-cifra"><small>Visitas</small><b>${visitas}</b></div>
    <div class="fin-cifra"><small>Promedio por visita</small><b>${$$(visitas ? total / visitas : 0)}</b></div></div>`;
  const pres = presupuestoPeriodo("restaurantes");
  if (pres) html += barra((total / pres) * 100, cat("restaurantes").color) + `<p class="fin-nota">${Math.round((total / pres) * 100)}% del presupuesto de restaurantes</p>`;

  html += `<p class="seccion">Por restaurante</p><div class="caja">`;
  html += lugares.length ? `<div class="fin-tabla"><span class="cab">Lugar</span><span class="cab c">Visitas</span><span class="cab d">Total</span>` +
    lugares.map((e) => `<span><b>${C.esc(e.nombre)}</b><small>Prom. ${$$(e.total / e.visitas)} · últ. ${C.esc(C.fechaBonita(e.ultima).toLowerCase())}</small></span>
      <span class="c">${e.visitas}</span><span class="d">${$$(e.total)}</span>`).join("") + `</div>`
    : `<p class="vacio">Sin visitas a restaurantes en este periodo.</p>`;
  html += `</div>`;

  // Últimos 6 meses (hasta el mes del periodo elegido)
  const r = C.fparse(est.ref), meses = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(r.getFullYear(), r.getMonth() - i, 1);
    const p = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const l = movs.filter((m) => esRest(m) && m.fecha.startsWith(p));
    meses.push({ e: C.MESES[d.getMonth()].slice(0, 3), v: sumar(l), n: l.length, hoy: C.hoy().startsWith(p) });
  }
  const max = Math.max(1, ...meses.map((m) => m.v));
  html += `<div class="caja"><p class="fin-sub">Últimos 6 meses</p><div class="fin-tend rest">` + meses.map((m) =>
    `<div class="fb ${m.hoy ? "hoy" : ""}" title="${$$(m.v)} · ${m.n} visitas"><em>${m.v ? $$(m.v) : ""}</em><i style="height:${Math.round((m.v / max) * 100)}%;background:${cat("restaurantes").color}"></i><span>${m.e}<br>${m.n} vis.</span></div>`).join("") +
    `</div></div>`;

  const ult = delPer.slice().sort((x, y) => (y.fecha + (y.creadoMs || 0)).localeCompare(x.fecha + (x.creadoMs || 0)));
  html += `<p class="seccion">Visitas del periodo</p><div class="caja">${ult.length ? ult.map(filaMov).join("") : `<p class="vacio">Sin visitas.</p>`}</div>`;
  html += `<div class="fila-btns"><button class="btn" data-fin-revisar="1">Revisar gastos de Otros y Extras</button></div>`;
  return html;
}

// Lista para pasar a Restaurantes gastos que quedaron en Otros o Extras
const PALABRAS_REST = ["restaurant", "asadero", "ahumadero", "taco", "taqueria", "pizza", "sushi", "cafe", "cafeteria", "burger",
  "hamburg", "bistro", "cocina", "comida", "mariscos", "marisqueria", "pollo", "antojitos", "cantina", "starbucks", "vips",
  "sanborns", "toks", "alitas", "wings", "ramen", "tortas", "pozole", "birria", "carnitas", "fonda", "brunch", "desayuno",
  "cena", "parrilla", "steak", "grill", "panaderia", "helado", "nieve", "crepas", "hot dog", "pasteleria", "cerveceria", "bar"];
function formRevisar() {
  const conocidos = new Set(movs.filter(esRest).map((m) => claveLugar(m.nota)).filter(Boolean));
  const cand = movs.filter((m) => m.tipo !== "ingreso" && ["otros", "extras"].includes(m.categoria))
    .sort((x, y) => y.fecha.localeCompare(x.fecha)).slice(0, 60);
  const parece = (m) => { const k = claveLugar(m.nota); return conocidos.has(k) || PALABRAS_REST.some((p) => (" " + k + " ").includes(p)); };
  C.abrirHoja(`<h2>¿Cuáles fueron restaurantes?</h2>
  <p class="vacio" style="margin-top:-6px">Gastos en Otros y Extras. Vienen marcados los que parecen restaurante; ajusta y confirma.</p>
  <form data-fin-form="revisar" novalidate><div class="caja">${cand.length ? cand.map((m) => `<label class="item">
      <input type="checkbox" name="ids" value="${m.id}" ${parece(m) ? "checked" : ""}>
      <div class="txt"><span>${C.esc(m.nota || cat(m.categoria).nombre)}</span><small>${C.esc(cat(m.categoria).nombre)} · ${C.esc(C.fechaBonita(m.fecha))}</small></div>
      <b style="font-weight:600">${$$(m.monto)}</b></label>`).join("") : `<p class="vacio">No hay gastos en Otros ni Extras.</p>`}</div>
    <div class="fila-btns"><button type="button" class="btn" data-fin-cerrar="1">Cancelar</button>${cand.length ? `<button class="btn primario">Pasar a Restaurantes</button>` : ""}</div>
  </form>`);
}

function lugaresHtml(catId) {
  const l = lugaresFrecuentes(catId);
  if (!l.length) return "";
  return `<div class="chips envolver" style="padding-bottom:6px">${l.map((n) => chip("data-fin-lugar", n, n, false)).join("")}
    <button type="button" class="chip" data-fin-lugar="">✏️ Otro</button></div>`;
}

// ---------- Para la pantalla Hoy y el Calendario ----------
export function seccionHoy() {
  if (!C || !compromisos.length) return "";
  const h = C.hoy();
  const lista = pagosEntre(C.addDias(h, -120), C.addDias(h, 7)).filter((p) => p.estado !== "pagado");
  if (!lista.length) return "";
  const total = sumar(lista.map((p) => ({ monto: p.c.monto })));
  return `<p class="seccion">💲 Pagos pendientes (próximos 7 días) · ${$$(total)}</p><div class="caja">${lista.slice(0, 6).map((p) => filaPago(p)).join("")}
    ${lista.length > 6 ? `<button class="btn grande" data-fin-irpagos="1">Ver los ${lista.length}</button>` : ""}</div>`;
}
export function pagosDia(f) {
  if (!C) return "";
  const l = pagosEntre(f, f);
  return l.length ? `<p class="seccion">💲 Pagos</p><div class="caja">${l.map((p) => filaPago(p)).join("")}</div>` : "";
}
export const hayPagoDia = (f) => !!C && pagosEntre(f, f).length > 0;

// ---------- Formularios ----------
function chipsGrupo(grupo, opciones, sel) {
  return `<input type="hidden" name="${grupo}" value="${C.esc(sel ?? "")}"><div class="chips envolver" data-fin-grupo="${grupo}">` +
    opciones.map(([v, t, color]) => chip("data-fin-pick", v, t, String(v) === String(sel ?? ""), color)).join("") + `</div>`;
}
const opcionesQuien = () => C.miembros().map((m) => [m.id, m.nombre || m.email]);
const fechaChips = (sel) => [[C.hoy(), "Hoy"], [C.addDias(C.hoy(), -1), "Ayer"]];

function formMov(m = {}, tipoInicial = "gasto") {
  const tipo = m.tipo || tipoInicial;
  const cats = catsDe(tipo);
  const catSel = m.categoria || (tipo === "gasto" ? "super" : "sueldo");
  const fecha = m.fecha || C.hoy();
  C.abrirHoja(`<h2>${m.id ? "Editar" : "Registrar"} ${tipo === "ingreso" ? "ingreso" : "gasto"}</h2>
  <form data-fin-form="mov" data-id="${m.id || ""}" novalidate>
    ${m.id ? "" : `<div class="seg" style="margin-bottom:12px">${["gasto", "ingreso"].map((t) => `<button type="button" class="${t === tipo ? "activo" : ""}" data-fin-tipo="${t}">${t === "gasto" ? "Gasto" : "Ingreso"}</button>`).join("")}</div>`}
    <input type="hidden" name="tipo" value="${tipo}">
    <div class="campo"><span class="etq">Categoría</span>${chipsGrupo("categoria",
      (tipo === "gasto" ? [...RAPIDOS_GASTO.map(cat), ...cats.filter((c) => !RAPIDOS_GASTO.includes(c.id))] : cats)
        .map((c) => [c.id, `${c.icono || ""} ${c.nombre}`.trim(), null]), catSel)}</div>
    <div class="campo"><span class="etq">Monto</span><input name="monto" inputmode="decimal" placeholder="$ 0" value="${m.monto ?? ""}" class="fin-monto" autocomplete="off"></div>
    <div class="campo"><span class="etq">Fecha</span>${chipsGrupo("fecha", fechaChips().map(([v, t]) => [v, t]), fecha)}<input type="date" data-fin-fecha value="${C.esc(fecha)}"></div>
    <div class="campo"><span class="etq">${tipo === "ingreso" ? "¿Quién lo recibió?" : "¿Quién pagó?"}</span>${chipsGrupo("quien", opcionesQuien(), m.quien ?? C.yo().uid)}</div>
    ${tipo === "gasto" ? `<div class="campo"><span class="etq">Forma de pago</span>${chipsGrupo("metodo", METODOS.map((x) => [x, x]), m.metodo ?? "Tarjeta")}</div>` : ""}
    <div class="campo"><label id="fin-nota-etq">${etiquetaNota(tipo, catSel)}</label>
      <div id="fin-lugares">${lugaresHtml(catSel)}</div>
      <input name="nota" value="${C.esc(m.nota || "")}" placeholder="${tipo === "ingreso" ? "Ej. Quincena" : catSel === "restaurantes" ? "Ej. La Cereza del Café" : "Ej. Walmart Satélite, despensa semanal"}" autocomplete="off"></div>
    <div class="fila-btns"><button type="button" class="btn" data-fin-cerrar="1">Cancelar</button><button class="btn primario">Guardar</button></div>
    ${m.id ? `<div class="fila-btns"><button type="button" class="btn peligro" data-fin-borrarmov="${m.id}">Borrar movimiento</button></div>` : ""}
  </form>`);
  if (!m.id) setTimeout(() => document.querySelector("#hoja [name=monto]")?.focus(), 150);
}

function etiquetaNota(tipo, catId) {
  if (tipo === "ingreso") return "Concepto (opcional)";
  return catId === "restaurantes" ? "¿En qué restaurante?" : "Tienda o nota (opcional)";
}

function siguienteFecha(dia) {
  const h = C.fparse(C.hoy());
  let d = new Date(h.getFullYear(), h.getMonth(), Math.min(dia, diasMes(C.hoy())));
  if (C.fstr(d) < C.hoy()) d = new Date(h.getFullYear(), h.getMonth() + 1, dia);
  return C.fstr(d);
}

function formComp(c = {}) {
  const fam = C.familia();
  C.abrirHoja(`<h2>${c.id ? "Editar pago fijo" : "Nuevo pago fijo"}</h2>
  <form data-fin-form="comp" data-id="${c.id || ""}" novalidate>
    ${c.id ? "" : `<div class="campo"><span class="etq">Plantillas rápidas</span><div class="chips envolver">${PLANTILLAS.map(([n]) => chip("data-fin-plantilla", n, n, false)).join("")}</div></div>`}
    <div class="campo"><label>Nombre</label><input name="nombre" value="${C.esc(c.nombre || "")}" placeholder="Ej. Colegiatura Sebastián, Luz CFE" autocomplete="off"></div>
    <div class="campo"><span class="etq">Categoría</span>${chipsGrupo("categoria", catsDe("gasto").map((x) => [x.id, `${x.icono || ""} ${x.nombre}`.trim(), null]), c.categoria || "servicios")}</div>
    <div class="campo"><span class="etq">Monto</span><input name="monto" inputmode="decimal" placeholder="$ 0" value="${c.monto ?? ""}" class="fin-monto"></div>
    <div class="campo"><span class="etq">¿Cada cuándo?</span>${chipsGrupo("frecuencia", Object.entries(FRECUENCIAS), c.frecuencia || "mensual")}
      <div id="fin-personal" class="caja ${c.frecuencia === "personalizado" ? "" : "oculto"}" style="margin-top:6px">
        <div class="fila-cada"><span>Cada</span>
          <input type="number" name="cada" min="1" max="99" inputmode="numeric" value="${C.esc(c.cada || 1)}" style="width:72px;text-align:center" data-fin-cada>
          ${chipsGrupo("unidad", [["dia", "días"], ["semana", "semanas"], ["mes", "meses"]], c.unidad || "mes")}</div>
        <p class="vacio" id="fin-texto-personal" style="margin:8px 0 0;padding:0">Ej. cada 15 días, cada 4 meses.</p>
      </div></div>
    <div class="campo"><label>${c.id ? "Fecha de pago (primera o de referencia)" : "Próxima fecha de pago"}</label><input type="date" name="fechaInicio" value="${C.esc(c.fechaInicio || siguienteFecha(10))}"></div>
    ${fam.length ? `<div class="campo"><span class="etq">¿De quién es? (opcional)</span><div class="chips envolver">${fam.map((f) =>
      `<label class="chip" style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="para" value="${f.id}" ${(c.para || []).includes(f.id) ? "checked" : ""} style="width:16px;height:16px"><span class="punto" style="background:${C.esc(f.color)}"></span>${C.esc(f.nombre)}</label>`).join("")}</div></div>` : ""}
    <div class="campo"><span class="etq">Avisarme</span><div class="chips envolver">${AVISOS.map(([v, t]) =>
      `<label class="chip" style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="avisos" value="${v}" ${(c.avisos || [3, 0]).includes(v) ? "checked" : ""} style="width:16px;height:16px">${t}</label>`).join("")}</div></div>
    <div class="campo"><label>Termina (opcional)</label><input type="date" name="hasta" value="${C.esc(c.hasta || "")}"></div>
    <div class="campo"><label>Notas (opcional)</label><input name="notas" value="${C.esc(c.notas || "")}" placeholder="Ej. Referencia, cuenta CLABE, se paga en línea"></div>
    <div class="fila-btns"><button type="button" class="btn" data-fin-cerrar="1">Cancelar</button><button class="btn primario">Guardar</button></div>
    ${c.id ? `<div class="fila-btns"><button type="button" class="btn" data-fin-pausar="${c.id}">${c.activo === false ? "Reactivar" : "Pausar"}</button><button type="button" class="btn peligro" data-fin-borrarcomp="${c.id}">Borrar</button></div>` : ""}
  </form>`);
}

function formPagar(cid, vence) {
  const c = compromisos.find((x) => x.id === cid); if (!c) return;
  C.abrirHoja(`<h2>Pagar ${C.esc(c.nombre)}</h2>
  <p class="vacio" style="margin-top:-6px">Vence ${C.fechaLarga(vence)}${c.notas ? ` · ${C.esc(c.notas)}` : ""}</p>
  <form data-fin-form="pago" data-cid="${cid}" data-vence="${vence}" novalidate>
    <div class="campo"><span class="etq">Monto pagado</span><input name="monto" inputmode="decimal" value="${c.monto ?? ""}" class="fin-monto"></div>
    <div class="campo"><span class="etq">Fecha de pago</span>${chipsGrupo("fecha", fechaChips(), C.hoy())}<input type="date" data-fin-fecha value="${C.hoy()}"></div>
    <div class="campo"><span class="etq">¿Quién pagó?</span>${chipsGrupo("quien", opcionesQuien(), C.yo().uid)}</div>
    <div class="campo"><span class="etq">Forma de pago</span>${chipsGrupo("metodo", METODOS.map((x) => [x, x]), "Transferencia")}</div>
    <div class="fila-btns"><button type="button" class="btn" data-fin-cerrar="1">Cancelar</button><button class="btn primario">✓ Marcar pagado</button></div>
  </form>`);
}

// ---------- Exportar ----------
function exportar() {
  const [a, b] = rangoPeriodo();
  const filas = [["Fecha", "Tipo", "Categoría", "Monto", "Quién", "Forma de pago", "Nota / tienda", "Pago fijo", "Vencimiento"]];
  movs.filter(enRango(a, b)).sort((x, y) => x.fecha.localeCompare(y.fecha)).forEach((m) => {
    const c = compromisos.find((x) => x.id === m.compromisoId);
    filas.push([m.fecha, m.tipo === "ingreso" ? "Ingreso" : "Gasto", cat(m.categoria).nombre, String(m.monto).replace(".", "."),
      m.quien ? C.nombreDe(m.quien) : "", m.metodo || "", m.nota || "", c ? c.nombre : "", m.vence || ""]);
  });
  const csv = "﻿" + filas.map((f) => f.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const el = document.createElement("a");
  el.href = url; el.download = `finanzas-${a}_a_${b}.csv`; document.body.appendChild(el); el.click(); el.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  C.toast("Archivo descargado: ábrelo con Excel o Google Sheets");
}

// ---------- Eventos ----------
function elegir(t) {
  const g = t.closest("[data-fin-grupo]"); if (!g) return;
  const f = t.closest("form");
  f.querySelector(`[name="${g.dataset.finGrupo}"]`).value = t.dataset.finPick;
  g.querySelectorAll(".chip").forEach((c) => c.classList.toggle("activo", c === t));
  if (g.dataset.finGrupo === "fecha") { const i = f.querySelector("[data-fin-fecha]"); if (i) i.value = t.dataset.finPick; }
  if (g.dataset.finGrupo === "categoria" && f.dataset.finForm === "mov") {
    const tipo = f.querySelector("[name=tipo]")?.value || "gasto", c = t.dataset.finPick;
    const box = f.querySelector("#fin-lugares"); if (box) box.innerHTML = lugaresHtml(c);
    const etq = f.querySelector("#fin-nota-etq"); if (etq) etq.textContent = etiquetaNota(tipo, c);
    if (c === "restaurantes") f.nota.placeholder = "Ej. La Cereza del Café";
  }
  if (g.dataset.finGrupo === "frecuencia") f.querySelector("#fin-personal")?.classList.toggle("oculto", t.dataset.finPick !== "personalizado");
  textoPersonalFin(f);
}

function textoPersonalFin(f) {
  const el = f && f.querySelector("#fin-texto-personal"); if (!el) return;
  const fd = new FormData(f);
  el.textContent = "Se pagará: " + textoFrecuencia({ frecuencia: "personalizado", cada: fd.get("cada"), unidad: fd.get("unidad") }).toLowerCase();
}

export function manejarClick(e) {
  const t = e.target.closest("button, [data-fin-editcomp], [data-fin-editmov]"); if (!t || !C) return false;
  const d = t.dataset, { db, fs } = C;
  if (d.finPick !== undefined) { elegir(t); return true; }
  if (d.finTab) { est.tab = d.finTab; C.irA("finanzas"); return true; }
  if (d.finPeriodo) { est.periodo = d.finPeriodo; C.render(); return true; }
  if (d.finMover) { moverRef(Number(d.finMover)); C.render(); return true; }
  if (d.finCatmov) { est.catMov = d.finCatmov; C.render(); return true; }
  if (d.finVercat) {
    if (d.finVercat === "restaurantes") est.tab = "rest"; else { est.catMov = d.finVercat; est.tab = "movs"; }
    C.render(); window.scrollTo(0, 0); return true;
  }
  if (d.finLugar !== undefined) {
    const f = t.closest("form"); f.nota.value = d.finLugar;
    t.closest(".chips").querySelectorAll(".chip").forEach((c) => c.classList.toggle("activo", c === t && !!d.finLugar));
    if (!d.finLugar) f.nota.focus();
    return true;
  }
  if (d.finRevisar) { formRevisar(); return true; }
  if (d.finNuevo) { formMov({}, d.finNuevo); return true; }
  if (d.finTipo) { formMov({}, d.finTipo); return true; }
  if (d.finNuevocomp) { formComp(); return true; }
  if (d.finEditcomp) { formComp(compromisos.find((c) => c.id === d.finEditcomp)); return true; }
  if (d.finEditmov) { const m = movs.find((x) => x.id === d.finEditmov); if (m) formMov(m); return true; }
  if (d.finPagar) { const [cid, v] = d.finPagar.split("|"); formPagar(cid, v); return true; }
  if (d.finIrpagos) { est.tab = "pagos"; C.irA("finanzas"); return true; }
  if (d.finCerrar) { C.cerrarHoja(); return true; }
  if (d.finExportar) { exportar(); return true; }
  if (d.finDeshacer) {
    if (confirm("¿Deshacer este pago? Se borra el gasto registrado.")) fs.deleteDoc(fs.doc(db, "fin_movs", d.finDeshacer)).catch(C.fallo);
    return true;
  }
  if (d.finBorrarmov) {
    if (confirm("¿Borrar este movimiento?")) { fs.deleteDoc(fs.doc(db, "fin_movs", d.finBorrarmov)).catch(C.fallo); C.cerrarHoja(); C.toast("Borrado"); }
    return true;
  }
  if (d.finBorrarcomp) {
    if (confirm("¿Borrar este pago fijo? Los pagos ya registrados se conservan como gastos.")) {
      fs.deleteDoc(fs.doc(db, "fin_compromisos", d.finBorrarcomp)).catch(C.fallo); C.cerrarHoja(); C.toast("Borrado");
    }
    return true;
  }
  if (d.finPausar) {
    const c = compromisos.find((x) => x.id === d.finPausar);
    fs.updateDoc(fs.doc(db, "fin_compromisos", c.id), { activo: c.activo === false }).catch(C.fallo);
    C.cerrarHoja(); C.toast(c.activo === false ? "Reactivado" : "Pausado: no se cobrará ni avisará");
    return true;
  }
  if (d.finPlantilla) {
    const p = PLANTILLAS.find(([n]) => n === d.finPlantilla), f = t.closest("form");
    f.nombre.value = p[0];
    [["categoria", p[1]], ["frecuencia", p[2]]].forEach(([g, v]) => {
      const b = f.querySelector(`[data-fin-grupo="${g}"] [data-fin-pick="${v}"]`); if (b) elegir(b);
    });
    t.closest(".chips").querySelectorAll(".chip").forEach((c) => c.classList.toggle("activo", c === t));
    f.nombre.focus();
    return true;
  }
  return false;
}

export function manejarCambio(e) {
  const t = e.target, d = t.dataset; if (!C) return;
  const { db, fs } = C;
  if (d.finFecha !== undefined) {
    const f = t.closest("form");
    f.querySelector("[name=fecha]").value = t.value;
    f.querySelectorAll("[data-fin-grupo=fecha] .chip").forEach((c) => c.classList.toggle("activo", c.dataset.finPick === t.value));
  }
  if (d.finCada !== undefined) textoPersonalFin(t.closest("form"));
  if (d.finPresu) fs.updateDoc(fs.doc(db, "fin_categorias", d.finPresu), { presupuesto: num(t.value) }).then(() => C.toast("Presupuesto guardado")).catch(C.fallo);
  if (d.finCatcolor) fs.updateDoc(fs.doc(db, "fin_categorias", d.finCatcolor), { color: t.value }).catch(C.fallo);
}

export function manejarEnvio(e) {
  const f = e.target; if (!f.dataset.finForm || !C) return false;
  e.preventDefault();
  const { db, fs } = C, fd = new FormData(f), yo = C.yo();
  switch (f.dataset.finForm) {
    case "mov": {
      const monto = num(fd.get("monto"));
      if (!monto) { C.toast("Escribe el monto"); f.monto.focus(); return true; }
      const datos = {
        tipo: fd.get("tipo"), categoria: fd.get("categoria"), monto, fecha: fd.get("fecha") || C.hoy(),
        quien: fd.get("quien") || yo.uid, metodo: fd.get("metodo") || "", nota: (fd.get("nota") || "").trim(),
        actualizadoPor: yo.uid, actualizado: fs.serverTimestamp()
      };
      if (f.dataset.id) fs.updateDoc(fs.doc(db, "fin_movs", f.dataset.id), datos).catch(C.fallo);
      else fs.addDoc(fs.collection(db, "fin_movs"), { ...datos, creadoPor: yo.uid, creadoMs: Date.now() }).catch(C.fallo);
      C.cerrarHoja(); C.toast(`Guardado: ${$$(monto)}`);
      return true;
    }
    case "pago": {
      const c = compromisos.find((x) => x.id === f.dataset.cid);
      const monto = num(fd.get("monto"));
      if (!monto) { C.toast("Escribe el monto"); return true; }
      fs.addDoc(fs.collection(db, "fin_movs"), {
        tipo: "gasto", categoria: c.categoria, monto, fecha: fd.get("fecha") || C.hoy(), quien: fd.get("quien") || yo.uid,
        metodo: fd.get("metodo") || "", nota: c.nombre, compromisoId: c.id, vence: f.dataset.vence,
        creadoPor: yo.uid, creadoMs: Date.now(), actualizado: fs.serverTimestamp()
      }).catch(C.fallo);
      C.cerrarHoja(); C.toast(`✓ ${c.nombre} pagado`);
      return true;
    }
    case "comp": {
      const nombre = (fd.get("nombre") || "").trim(), monto = num(fd.get("monto"));
      if (!nombre) { C.toast("Escribe el nombre del pago"); f.nombre.focus(); return true; }
      if (!fd.get("fechaInicio")) { C.toast("Elige la fecha de pago"); return true; }
      const datos = {
        nombre, monto, categoria: fd.get("categoria") || "servicios", frecuencia: fd.get("frecuencia") || "mensual",
        cada: fd.get("frecuencia") === "personalizado" ? Math.max(1, Math.min(99, Math.round(Number(fd.get("cada")) || 1))) : 1,
        unidad: fd.get("frecuencia") === "personalizado" ? fd.get("unidad") || "mes" : "",
        fechaInicio: fd.get("fechaInicio"), hasta: fd.get("hasta") || "", para: fd.getAll("para"),
        avisos: fd.getAll("avisos").map(Number), notas: (fd.get("notas") || "").trim(), actualizadoPor: yo.uid
      };
      if (f.dataset.id) fs.updateDoc(fs.doc(db, "fin_compromisos", f.dataset.id), datos).catch(C.fallo);
      else {
        // Solo cuenta como vencido lo del último mes antes de darlo de alta (no meses viejos)
        const desde = datos.fechaInicio < C.addDias(C.hoy(), -31) ? C.addDias(C.hoy(), -31) : datos.fechaInicio;
        fs.addDoc(fs.collection(db, "fin_compromisos"), { ...datos, desde, activo: true, creadoPor: yo.uid }).catch(C.fallo);
      }
      C.cerrarHoja(); C.toast("Pago fijo guardado");
      return true;
    }
    case "revisar": {
      const ids = fd.getAll("ids");
      if (!ids.length) { C.toast("No marcaste ninguno"); return true; }
      const b = fs.writeBatch(db);
      ids.forEach((id) => b.update(fs.doc(db, "fin_movs", id), { categoria: "restaurantes" }));
      b.commit().then(() => C.toast(`${ids.length} pasado${ids.length === 1 ? "" : "s"} a Restaurantes`)).catch(C.fallo);
      C.cerrarHoja();
      return true;
    }
    case "cat":
    case "catingreso": {
      const nombre = (fd.get("nombre") || "").trim(); if (!nombre) return true;
      const colores = ["#7F77DD", "#1D9E75", "#D85A30", "#D4537E", "#378ADD", "#639922", "#BA7517"];
      fs.addDoc(fs.collection(db, "fin_categorias"), {
        nombre, color: colores[categorias.length % colores.length], icono: "•",
        tipo: f.dataset.finForm === "cat" ? "gasto" : "ingreso", presupuesto: 0, orden: 50 + categorias.length
      }).catch(C.fallo);
      f.reset();
      return true;
    }
  }
  return false;
}
