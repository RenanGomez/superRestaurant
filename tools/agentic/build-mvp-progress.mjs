#!/usr/bin/env node
// Genera MVP_PROGRESS.html (standalone, sin red) desde docs/agentic/mvp-progress.json.
// Uso: node tools/agentic/build-mvp-progress.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dataPath = resolve(root, "docs/agentic/mvp-progress.json");
const outPath = resolve(root, "MVP_PROGRESS.html");

const data = JSON.parse(readFileSync(dataPath, "utf8"));

const score = (status) =>
  status === "done" ? 1 : status === "in_progress" ? 0.5 : status === "blocked" ? 0 : 0;

const pct = (n) => `${Math.round(n * 100)}%`;

const waveScore = (wave) =>
  wave.items.length === 0 ? 0 : wave.items.reduce((acc, i) => acc + score(i.status), 0) / wave.items.length;

const totalWeight = data.waves.reduce((a, w) => a + (w.weight || 1), 0);
const overall = data.waves.reduce((a, w) => a + (w.weight || 1) * waveScore(w), 0) / totalWeight;

const doneCount = data.waves.flatMap((w) => w.items).filter((i) => i.status === "done").length;
const itemCount = data.waves.flatMap((w) => w.items).length;

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const statusLabel = {
  done: "Hecho",
  in_progress: "En curso",
  pending: "Pendiente",
  blocked: "Bloqueado",
};

const gates = data.gates
  .map(
    (g) => `
      <li class="gate gate-${esc(g.status)}">
        <span class="dot" aria-hidden="true"></span>
        <span class="gate-label">${esc(g.label)}</span>
        <span class="gate-note">${esc(g.note)}</span>
        <span class="gate-status">${esc(g.status === "done" ? "verde" : g.status === "running" ? "corriendo" : g.status === "fail" ? "rojo" : "pendiente")}</span>
      </li>`,
  )
  .join("");

const waves = data.waves
  .map((w, wi) => {
    const s = waveScore(w);
    const items = w.items
      .map(
        (i) => `
        <tr class="item item-${esc(i.status)}" data-status="${esc(i.status)}">
          <td class="id">${esc(i.id)}</td>
          <td>
            <div class="item-title">${esc(i.title)}</div>
            <div class="item-detail">${esc(i.detail)}</div>
            <div class="item-meta"><span class="tag">nivel ${esc(i.level)}</span><span class="evidence">${esc(i.evidence)}</span></div>
          </td>
          <td class="gate-cell">${esc(i.gate)}</td>
          <td class="status"><span class="badge badge-${esc(i.status)}">${statusLabel[i.status] || esc(i.status)}</span></td>
        </tr>`,
      )
      .join("");
    return `
    <section class="wave" id="wave-${esc(w.id)}">
      <header class="wave-head">
        <div>
          <h2><span class="wave-id">${esc(w.id)}</span> ${esc(w.name)}</h2>
          <p class="goal">${esc(w.goal)}</p>
          ${w.next ? `<p class="next"><strong>Ahora:</strong> ${esc(w.next)}</p>` : ""}
        </div>
        <div class="wave-score">
          <div class="big">${pct(s)}</div>
          <div class="small">${w.items.filter((i) => i.status === "done").length}/${w.items.length} hechos</div>
          ${typeof w.built === "number" ? `<div class="small">construido ${pct(w.built / 100)}</div>` : ""}
        </div>
      </header>
      <div class="bar"><span style="width:${pct(s)}"></span></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>ID</th><th>Entregable</th><th>Criterio de aceptación</th><th>Estado</th></tr></thead>
          <tbody>${items}</tbody>
        </table>
      </div>
    </section>`;
  })
  .join("");

const blockers = data.blockers
  .map(
    (b) => `
      <article class="blocker">
        <h3>${esc(b.id)} · ${esc(b.title)}</h3>
        <p><strong>Impacto:</strong> ${esc(b.impact)}</p>
        <p><strong>Acción:</strong> ${esc(b.action)}</p>
      </article>`,
  )
  .join("");

const definition = data.definition.map((d) => `<li>${esc(d)}</li>`).join("");
const history = data.history
  .map((h) => `<li><time>${esc(h.at.replace("T", " ").slice(0, 16))}</time> ${esc(h.text)}</li>`)
  .join("");

const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(data.meta.title)}</title>
<style>
  :root{
    --bg:#0b1220; --panel:#111a2b; --panel2:#0e1726; --line:#233149; --text:#e8eefc; --muted:#9fb0cc;
    --accent:#5b8cff; --accent2:#37d0a0; --warn:#f5b64a; --bad:#ff6b6b; --done:#37d0a0;
    --radius:14px; --shadow:0 10px 30px rgba(0,0,0,.25);
  }
  @media (prefers-color-scheme: light){
    :root{ --bg:#f4f6fb; --panel:#ffffff; --panel2:#f8faff; --line:#dfe6f3; --text:#16203a; --muted:#5a6a86; --shadow:0 8px 24px rgba(22,32,58,.08); }
  }
  *{box-sizing:border-box}
  html,body{margin:0;padding:0}
  body{background:var(--bg);color:var(--text);font:15px/1.5 "Segoe UI",system-ui,-apple-system,Roboto,sans-serif;padding:28px 20px 60px}
  .wrap{max-width:1180px;margin:0 auto}
  header.hero{display:flex;flex-wrap:wrap;gap:24px;align-items:center;justify-content:space-between;background:linear-gradient(135deg,var(--panel),var(--panel2));border:1px solid var(--line);border-radius:var(--radius);padding:26px 28px;box-shadow:var(--shadow)}
  .hero h1{margin:0 0 6px;font-size:clamp(22px,3vw,32px);letter-spacing:-.02em}
  .hero .sub{margin:0;color:var(--muted)}
  .hero .meta{margin-top:10px;font-size:13px;color:var(--muted)}
  .now{margin-top:12px;font-size:13.5px;color:var(--text);background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:8px 12px;display:flex;gap:8px;align-items:flex-start;max-width:62ch}
  .live{width:8px;height:8px;border-radius:50%;background:var(--warn);margin-top:6px;flex:0 0 auto;animation:pulse 1.4s infinite}
  .next{margin:8px 0 0;font-size:13.5px;color:var(--text)}
  .next strong{color:var(--accent)}
  .ring{--p:${pct(overall)};width:150px;height:150px;border-radius:50%;display:grid;place-items:center;background:conic-gradient(var(--accent) var(--p), var(--line) 0);position:relative;flex:0 0 auto}
  .ring::before{content:"";position:absolute;inset:10px;border-radius:50%;background:var(--panel)}
  .ring div{position:relative;text-align:center}
  .ring .num{font-size:30px;font-weight:700;line-height:1}
  .ring .cap{font-size:12px;color:var(--muted)}
  .summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px;margin:18px 0 26px}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:16px 18px}
  .card .k{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
  .card .v{font-size:24px;font-weight:700;margin-top:4px}
  .card .n{font-size:13px;color:var(--muted);margin-top:2px}
  .chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 22px}
  .legend{margin:0 0 22px;color:var(--muted);font-size:13px;max-width:90ch}  .chip{display:inline-flex;align-items:center;gap:7px;border:1px solid var(--line);background:var(--panel);border-radius:999px;padding:6px 12px;font-size:12.5px;color:var(--muted)}
  .chip i{width:7px;height:7px;border-radius:50%;background:var(--muted);flex:0 0 auto}
  .chip-done{color:var(--text);border-color:rgba(55,208,160,.45)}
  .chip-done i{background:var(--done)}
  .chip-in_progress{border-color:rgba(245,182,74,.5);color:var(--text)}
  .chip-in_progress i{background:var(--warn);animation:pulse 1.3s infinite}
  nav.jump{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 22px}  nav.jump a{color:var(--text);text-decoration:none;border:1px solid var(--line);background:var(--panel);padding:7px 12px;border-radius:999px;font-size:13px}
  nav.jump a:hover{border-color:var(--accent)}
  section.panel{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:20px 22px;margin-bottom:20px;box-shadow:var(--shadow)}
  section.panel h2{margin:0 0 12px;font-size:19px}
  ul.clean{margin:0;padding-left:20px}
  ul.clean li{margin:6px 0}
  .wave{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:20px 22px;margin-bottom:20px;box-shadow:var(--shadow);scroll-margin-top:16px}
  .wave-head{display:flex;gap:18px;justify-content:space-between;align-items:flex-start}
  .wave h2{margin:0;font-size:20px}
  .wave-id{display:inline-block;background:var(--accent);color:#fff;border-radius:8px;padding:2px 8px;font-size:13px;margin-right:6px;vertical-align:2px}
  .goal{margin:6px 0 0;color:var(--muted);max-width:70ch}
  .wave-score{text-align:right;min-width:96px}
  .wave-score .big{font-size:26px;font-weight:700}
  .wave-score .small{font-size:12px;color:var(--muted)}
  .bar{height:8px;background:var(--line);border-radius:999px;overflow:hidden;margin:14px 0 16px}
  .bar span{display:block;height:100%;background:linear-gradient(90deg,var(--accent),var(--accent2));border-radius:999px}
  .table-wrap{overflow-x:auto}
  table{width:100%;border-collapse:collapse;font-size:14px;min-width:760px}
  th{text-align:left;color:var(--muted);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.06em;border-bottom:1px solid var(--line);padding:8px 10px}
  td{border-bottom:1px solid var(--line);padding:12px 10px;vertical-align:top}
  tr:last-child td{border-bottom:0}
  td.id{font-family:ui-monospace,Consolas,monospace;color:var(--accent);white-space:nowrap;font-weight:600}
  .item-title{font-weight:600}
  .item-detail{color:var(--muted);font-size:13px;margin-top:2px}
  .item-meta{display:flex;gap:10px;flex-wrap:wrap;margin-top:6px;font-size:12px;color:var(--muted)}
  .tag{border:1px solid var(--line);padding:1px 7px;border-radius:999px}
  .evidence{font-family:ui-monospace,Consolas,monospace;font-size:11.5px;opacity:.9;word-break:break-all}
  .gate-cell{color:var(--muted);font-size:13px;max-width:260px}
  .badge{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap}
  .badge-done{background:rgba(55,208,160,.16);color:var(--done)}
  .badge-in_progress{background:rgba(245,182,74,.16);color:var(--warn)}
  .badge-pending{background:rgba(159,176,204,.14);color:var(--muted)}
  .badge-blocked{background:rgba(255,107,107,.16);color:var(--bad)}
  ul.gates{list-style:none;margin:0;padding:0;display:grid;gap:8px}
  .gate{display:grid;grid-template-columns:14px 1fr auto auto;gap:10px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:10px 12px}
  .gate .dot{width:9px;height:9px;border-radius:50%;background:var(--muted)}
  .gate-done .dot{background:var(--done)}
  .gate-running .dot{background:var(--warn);animation:pulse 1.2s infinite}
  .gate-fail .dot{background:var(--bad)}
  .gate-label{font-weight:600}
  .gate-note{color:var(--muted);font-size:12.5px}
  .gate-status{font-size:12px;color:var(--muted)}
  .grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:20px}
  .blocker{border:1px solid var(--line);border-radius:12px;padding:14px 16px;background:var(--panel2)}
  .blocker h3{margin:0 0 8px;font-size:16px}
  .blocker p{margin:4px 0;color:var(--muted);font-size:13.5px}
  .blocker strong{color:var(--text)}
  ol.timeline{list-style:none;margin:0;padding:0}
  ol.timeline li{border-left:2px solid var(--line);padding:0 0 14px 16px;position:relative;color:var(--muted)}
  ol.timeline li::before{content:"";position:absolute;left:-5px;top:5px;width:8px;height:8px;border-radius:50%;background:var(--accent)}
  ol.timeline time{display:block;font-size:12px;color:var(--accent);font-family:ui-monospace,Consolas,monospace}
  footer{color:var(--muted);font-size:12.5px;text-align:center;margin-top:28px}
  a{color:var(--accent)}
  @keyframes pulse{50%{opacity:.35}}
  @media (max-width:640px){
    body{padding:16px 12px 40px}
    header.hero{padding:18px}
    .ring{width:112px;height:112px}
    .ring .num{font-size:22px}
    .wave,.panel{padding:16px}
    .wave-head{flex-direction:column}
    .wave-score{text-align:left}
    .gate{grid-template-columns:14px 1fr auto}
    .gate-note{display:none}
  }
  @media print{
    body{background:#fff;color:#000;padding:0}
    header.hero,.wave,.panel{box-shadow:none;border-color:#ccc;background:#fff}
    nav.jump{display:none}
  }
</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <div>
      <h1>${esc(data.meta.title)}</h1>
      <p class="sub">${esc(data.meta.subtitle)}</p>
      <div class="meta">Plan: ${esc(data.meta.plan)} · Inicio: ${esc(data.meta.startedAt)} · Actualizado: ${esc(data.meta.updatedAt.replace("T", " ").slice(0, 16))}</div>
      <div class="meta">Orquestador: ${esc(data.meta.orchestrator)}</div>
      <div class="now"><span class="live" aria-hidden="true"></span>${esc(data.meta.status || "")}</div>
    </div>
    <div class="ring" role="img" aria-label="Avance global ${pct(overall)}">
      <div>
        <div class="num">${pct(overall)}</div>
        <div class="cap">avance ponderado</div>
      </div>
    </div>
  </header>

  <div class="summary">
    <div class="card"><div class="k">Items</div><div class="v">${doneCount}/${itemCount}</div><div class="n">hechos sobre el total del plan</div></div>
    <div class="card"><div class="k">Olas</div><div class="v">${data.waves.length}</div><div class="n">${data.waves.filter((w) => waveScore(w) === 1).length} completas</div></div>
    <div class="card"><div class="k">Construido</div><div class="v">${pct(data.waves.reduce((a, w) => a + (w.weight || 1) * ((w.built ?? 0) / 100), 0) / totalWeight)}</div><div class="n">código auditado, aún sin verificar todo</div></div>
    <div class="card"><div class="k">Cerrado</div><div class="v">${pct(overall)}</div><div class="n">con evidencia automatizada</div></div>
    <div class="card"><div class="k">Puertas</div><div class="v">${data.gates.filter((g) => g.status === "done").length}/${data.gates.length}</div><div class="n">verdes</div></div>
    <div class="card"><div class="k">Bloqueos</div><div class="v">${data.blockers.length}</div><div class="n">declarados, con acción</div></div>
  </div>

  ${data.highlights?.length ? `<div class="chips" aria-label="Actividad">${data.highlights.map((h) => `<span class="chip chip-${esc(h.s)}"><i aria-hidden="true"></i>${esc(h.t)}</span>`).join("")}</div>` : ""}

  <p class="legend">«Construido» mide el código que la auditoría encontró hecho. «Cerrado» mide solo lo que ya tiene evidencia automatizada. La distancia entre ambos es el trabajo de verificación que queda; no se marca verde lo que no se corrió.</p>

  <nav class="jump" aria-label="Olas">
    <a href="#definicion">Definición</a>
    ${data.waves.map((w) => `<a href="#wave-${esc(w.id)}">${esc(w.id)} · ${esc(w.name)}</a>`).join("")}
    <a href="#puertas">Puertas</a>
    <a href="#bloqueos">Bloqueos</a>
    <a href="#bitacora">Bitácora</a>
  </nav>

  <section class="panel" id="definicion">
    <h2>Qué significa «MVP 1.0 terminado»</h2>
    <ul class="clean">${definition}</ul>
    <p style="color:var(--muted);font-size:13.5px;margin-bottom:0">J8 (descuentos y cortesías) está diferida: se declara como deuda explícita, no como verde. La prueba física y las credenciales reales se sustituyen por emulación/CI y se registran como lote H.</p>
  </section>

  ${waves}

  <section class="panel" id="puertas">
    <h2>Puertas automáticas</h2>
    <ul class="gates">${gates}</ul>
  </section>

  <div class="grid2">
    <section class="panel" id="bloqueos">
      <h2>Bloqueos y sustitutos</h2>
      ${blockers}
    </section>
    <section class="panel" id="bitacora">
      <h2>Bitácora</h2>
      <ol class="timeline">${history}</ol>
    </section>
  </div>

  <footer>
    Generado por <code>tools/agentic/build-mvp-progress.mjs</code> desde <code>docs/agentic/mvp-progress.json</code>.
    Sin recursos externos: se abre sin red. Regenerar después de cada avance.
  </footer>
</div>
</body>
</html>`;

writeFileSync(outPath, html, "utf8");
console.log(`MVP_PROGRESS.html generado (${Math.round(overall * 100)}%) — ${doneCount}/${itemCount} items`);
