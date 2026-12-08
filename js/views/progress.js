// ============================================================
// progress.js – Fortschritt: Wochen-Streak, Verbesserungen,
// Gewichts-Verläufe pro Übung, Muskelverteilung, Cardio.
// ============================================================

import * as store from "../store.js";
import { exerciseHistory, lastCompletedSet, workoutVolume } from "../core/stats.js";
import { formatDate, formatDayLabel, formatVolume, formatWeight } from "../core/format.js";
import { muscleLabel } from "../core/validation.js";
import { esc, icon } from "../ui.js";

const DAY = 24 * 60 * 60 * 1000;

/** Montag 00:00 der Kalenderwoche (Epoch ms). */
function mondayOf(date) {
  const d = new Date(date);
  const day = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - day);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Stufe aus einer History-Zeile (Bodyweight): der Satz mit den meisten Wdh. */
function bestGradeOf(row) {
  const withGrade = (row?.sets || [])
    .filter((s) => s.grade != null && s.grade !== "")
    .sort((a, b) => (b.reps || 0) - (a.reps || 0));
  return withGrade[0]?.grade ?? null;
}

/**
 * Wochen-Schnitt: alle Trainings einer Kalenderwoche zu einem Wert zusammen-
 * fassen – der beste Wert zählt. So hängt die angezeigte Steigerung nicht von
 * der Anzahl der Sätze ab: Auch ein Trainingsabend mit wenigen Sätzen zeigt
 * seine Steigerung, solange ein Satz darüber lag.
 */
function weeklyAggregates(rows) {
  const weeks = new Map();
  for (const r of rows || []) {
    const key = mondayOf(r.date);
    const cur = weeks.get(key);
    if (!cur) {
      weeks.set(key, { date: key, bestOneRM: r.bestOneRM, bestWeight: r.bestWeight, bestReps: r.bestReps, grade: bestGradeOf(r) });
      continue;
    }
    if (r.bestOneRM > cur.bestOneRM) cur.bestOneRM = r.bestOneRM;
    if (r.bestWeight > cur.bestWeight) cur.bestWeight = r.bestWeight;
    if (r.bestReps > cur.bestReps) cur.bestReps = r.bestReps;
    const grade = bestGradeOf(r);
    if (grade != null && (cur.grade == null || Number(grade) > Number(cur.grade))) cur.grade = grade;
  }
  return [...weeks.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
}

/** Verlaufs-Kurve als SVG. metric: "e1rm" (Kraft) oder "reps" (Bodyweight). */
function sparkline(rows, metric = "e1rm") {
  const W = 600;
  const H = 190;
  const PL = 46;
  const PR = 14;
  const PT = 14;
  const PB = 34;
  const isReps = metric === "reps";
  const valueOf = (r) => (isReps ? r.bestReps : r.bestOneRM);
  const dotText = (p) =>
    isReps
      ? `${p.reps} Wdh${p.grade != null && p.grade !== "" ? ` (Stufe ${p.grade})` : ""}`
      : `${formatWeight(p.weight)} kg${p.reps ? ` × ${p.reps}` : ""}`;
  const fmt = (v) => (isReps ? Math.round(v) : formatWeight(v));

  const points = rows.map((r, i) => ({ x: new Date(r.date).getTime(), date: r.date, y: valueOf(r), reps: r.bestReps, weight: r.bestWeight, grade: bestGradeOf(r) }));
  if (points.length < 2) {
    const p = points[0];
    if (!p) return `<p class="empty">Noch keine Daten.</p>`;
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Verlauf">
      <circle cx="${W / 2}" cy="${H / 2}" r="5" fill="var(--accent)" />
      <text x="${W / 2}" y="${H / 2 - 14}" text-anchor="middle" class="spark-label">${esc(dotText(p))}</text>
      <text x="${W / 2}" y="${H - PT - 6}" text-anchor="middle" class="spark-label">${esc(formatDate(p.date))}</text>
    </svg>`;
  }
  const xMin = Math.min(...points.map((p) => p.x));
  const xMax = Math.max(...points.map((p) => p.x));
  // Auf 5 runden (kg bzw. Wdh), damit die Achsen klare Werte zeigen.
  const rawMax = Math.max(...points.map((p) => p.y));
  const rawMin = Math.min(...points.map((p) => p.y));
  const yMax = isReps ? Math.max(1, Math.ceil(rawMax)) : Math.ceil(rawMax / 5) * 5 || 5;
  const yMin = isReps ? 0 : Math.max(0, Math.floor(rawMin / 5) * 5 - 5);
  const span = Math.max(1, yMax - yMin);
  // Zeitachse von links (älter) nach rechts (neuer).
  const X = (t) => PL + (W - PR - PL) * ((t - xMin) / Math.max(1, xMax - xMin));
  const Y = (v) => H - PB - (H - PB - PT) * ((v - yMin) / span);

  const line = points.map((p, i) => `${i ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ");
  const dots = points
    .map(
      (p) => `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="3.5" fill="var(--accent)">
        <title>${esc(formatDate(p.date))}: ${esc(dotText(p))}</title>
      </circle>`
    )
    .join("");
  const yTicks = [0, 0.5, 1].map((f) => {
    const v = yMin + span * f;
    const y = Y(v).toFixed(1);
    return `<line x1="${PL}" x2="${W - PR}" y1="${y}" y2="${y}" class="spark-grid" />
      <text x="${PL - 6}" y="${Number(y) + 4}" text-anchor="end" class="spark-label">${esc(String(fmt(v)))}</text>`;
  });
  const first = points[0];
  const last = points[points.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Verlauf">
    ${yTicks}
    <path d="${line}" class="spark-line" />
    ${dots}
    <text x="${X(first.x).toFixed(1)}" y="${H - 12}" text-anchor="start" class="spark-label">${esc(formatDate(first.date))}</text>
    <text x="${X(last.x).toFixed(1)}" y="${H - 12}" text-anchor="end" class="spark-label">${esc(formatDate(last.date))}</text>
  </svg>`;
}

/** Kleine Trendlinie für die kompakte Übungsübersicht. */
function miniSparkline(rows, metric = "e1rm") {
  const W = 140;
  const H = 34;
  const isReps = metric === "reps";
  const values = (rows || []).map((r) => (isReps ? r.bestReps : r.bestOneRM));
  const last = values[values.length - 1] ?? 0;
  if (values.length < 2) {
    return `<svg class="ex-spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="Trend">
      <circle cx="${W / 2}" cy="${H / 2}" r="3.5" fill="var(--accent)" />
      <text x="${W / 2}" y="${H - 2}" text-anchor="middle" class="spark-label">${esc(isReps ? `${last} Wdh` : `${formatWeight(last)} kg`)}</text>
    </svg>`;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const X = (i) => 4 + (W - 8) * (i / (values.length - 1));
  const Y = (v) => H - 5 - (H - 12) * ((v - min) / span);
  const d = values.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
  return `<svg class="ex-spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="Trend">
    <path d="${d}" class="ex-spark-line" />
    <circle cx="${X(values.length - 1).toFixed(1)}" cy="${Y(last).toFixed(1)}" r="3" fill="var(--accent)" />
  </svg>`;
}

export async function renderProgress(ctx) {
  ctx.setTitle("Fortschritt");
  const [workouts, exercises] = await Promise.all([store.listWorkouts(), store.listExercises()]);
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const finished = (workouts || []).filter((w) => w.finishedAt && w.exercises?.some((e) => (e.sets || []).some((s) => s.done)));

  // ---- Kopf: diese Woche vs. letzte Woche ################################
  const thisMonday = mondayOf(new Date());
  const doneThisWeek = [];
  const lastWeek = [];
  for (const w of finished) {
    if (mondayOf(w.finishedAt) === thisMonday) doneThisWeek.push(w);
    else if (mondayOf(w.finishedAt) === thisMonday - 7 * DAY) lastWeek.push(w);
  }
  const thisVolume = doneThisWeek.reduce((sum, w) => sum + workoutVolume(w), 0);
  const lastVolume = lastWeek.reduce((sum, w) => sum + workoutVolume(w), 0);

  // ---- Wochen-Streak: fortlaufende Wochen mit Training ###################
  const activeWeeks = new Set(finished.map((w) => mondayOf(w.finishedAt)));
  let streak = 0;
  let cursor = activeWeeks.has(thisMonday) ? thisMonday : thisMonday - 7 * DAY;
  while (activeWeeks.has(cursor)) {
    streak++;
    cursor -= 7 * DAY;
  }
  // ---- Verbesserungen: e1RM-Fortschritt der letzten 90 Tage ##############
  const windowStart = Date.now() - 90 * DAY;
  const isCardioExercise = (id) => {
    const info = byId.get(id);
    return info?.muscle === "cardio" || info?.equipment === "cardio";
  };
  const trainedIds = [
    ...new Set(
      finished.flatMap((w) =>
        (w.exercises || []).filter((e) => (e.sets || []).some((s) => s.done)).map((e) => e.exerciseId)
      )
    ),
  ].filter((id) => !isCardioExercise(id)); // Cardio zählt nicht als Gewichtsverlauf
  const historyById = new Map();
  for (const id of trainedIds) historyById.set(id, exerciseHistory(finished, id));
  const improvements = [];
  for (const [id, rows] of historyById) {
    const recent = rows.filter((r) => new Date(r.date).getTime() >= windowStart);
    if (recent.length < 2) continue;
    const weeks = weeklyAggregates(recent);
    const first = weeks[0];
    const last = weeks[weeks.length - 1];
    const delta = last.bestOneRM - first.bestOneRM;
    if (delta <= 0) continue;
    improvements.push({
      id,
      name: byId.get(id)?.name || id,
      delta,
      pct: first.bestOneRM > 0 ? (delta / first.bestOneRM) * 100 : 0,
      weight: last.bestWeight,
      reps: last.bestReps,
      date: rows[rows.length - 1].date,
    });
  }
  improvements.sort((a, b) => b.delta - a.delta);
  const top = improvements.slice(0, 5);

  // ---- Übungsstatistik: jede Übung einzeln, kompakt und aufklappbar #####
  const statEntries = exercises
    .filter((e) => !isCardioExercise(e.id))
    .map((e) => {
      const rows = exerciseHistory(finished, e.id);
      const body = e.equipment === "koerpergewicht";
      const weeks = weeklyAggregates(rows);
      const first = weeks[0];
      const last = weeks[weeks.length - 1];
      const lastRow = rows[rows.length - 1];
      const delta = weeks.length >= 2 ? (body ? last.bestReps - first.bestReps : last.bestOneRM - first.bestOneRM) : null;
      return {
        id: e.id,
        name: e.name,
        muscle: e.muscle,
        equipment: e.equipment,
        rows,
        body,
        weeks,
        delta,
        trained: rows.length > 0,
        lastRow,
        lastWeek: last,
        firstWeek: first,
      };
    })
    .sort((a, b) => {
      if (a.trained !== b.trained) return a.trained ? -1 : 1;
      if (a.trained) {
        const byDate = new Date(b.lastRow.date) - new Date(a.lastRow.date);
        if (byDate) return byDate;
      }
      return a.name.localeCompare(b.name, "de");
    });

  /** Fortschritts-Plakette: Steigerung über den Wochen-Schnitt. */
  const trendBadge = (entry) => {
    if (!entry.trained) return "";
    if (entry.weeks.length < 2 || entry.delta === null) return `<span class="ex-stat-badge is-new">neu</span>`;
    const unit = entry.body ? "Wdh" : "kg";
    const value = entry.body ? String(Math.round(entry.delta)) : formatWeight(entry.delta);
    if (entry.delta > 0) return `<span class="ex-stat-badge is-up">+${esc(value)} ${unit}</span>`;
    if (entry.delta < 0) return `<span class="ex-stat-badge is-down">${esc(value)} ${unit}</span>`;
    return `<span class="ex-stat-badge">±0 ${unit}</span>`;
  };

  const statMeta = (entry) => {
    if (entry.body) {
      return `${entry.rows.length} ${entry.rows.length === 1 ? "Training" : "Trainings"} · ${entry.firstWeek.bestReps} → ${entry.lastWeek.bestReps} Wdh${
        entry.lastWeek.grade != null && entry.lastWeek.grade !== "" ? ` (Stufe ${esc(entry.lastWeek.grade)})` : ""
      }`;
    }
    const rise = entry.lastWeek.bestOneRM - entry.firstWeek.bestOneRM;
    return `${entry.rows.length} ${entry.rows.length === 1 ? "Training" : "Trainings"} · ${esc(formatWeight(entry.firstWeek.bestWeight))} → ${esc(
      formatWeight(entry.lastWeek.bestWeight)
    )} kg${rise > 0 ? ` · e1RM +${esc(formatWeight(rise))} kg` : ""}`;
  };

  const statEntry = (entry) => {
    const last = entry.lastRow;
    // Angezeigt wird die letzte Wiederholung des letzten Satzes (nicht der
    // schwerste Satz der Einheit) – passend zum „zuletzt <Datum>" daneben.
    const lastSet = lastCompletedSet(entry.rows) || last;
    const value = entry.body
      ? `${Number(lastSet?.reps) || last?.bestReps || 0} Wdh`
      : `${esc(formatWeight(Number(lastSet?.weight) || last?.bestWeight || 0))} kg${
          Number(lastSet?.reps) || last?.bestReps ? ` × ${Number(lastSet?.reps) || last.bestReps}` : ""
        }`;
    return `<details class="ex-stat" data-ex-stat data-name="${esc(entry.name.toLowerCase())}" data-muscle="${esc(
      muscleLabel(entry.muscle).toLowerCase()
    )}" data-trained="${entry.trained ? 1 : 0}" data-body="${entry.body ? 1 : 0}">
      <summary>
        <div class="ex-stat-top">
          <strong>${esc(entry.name)}</strong>
          ${trendBadge(entry)}
          <span class="ex-stat-chev">${icon("chevron")}</span>
        </div>
        <div class="ex-stat-info">
          <span class="muted">${esc(muscleLabel(entry.muscle))}${entry.trained ? ` · zuletzt ${esc(formatDayLabel(last.date))}` : " · noch keine Daten"}</span>
          ${entry.trained ? `<strong class="mono">${value}</strong>` : ""}
        </div>
        ${
          entry.trained
            ? `<div class="ex-stat-trend">${miniSparkline(entry.rows, entry.body ? "reps" : "e1rm")}<span class="ex-stat-meta">${
                entry.body ? `${entry.rows.length}×` : `e1RM ${esc(formatWeight(last.bestOneRM))} kg`
              }</span></div>`
            : ""
        }
      </summary>
      ${
        entry.trained
          ? `<div class="ex-stat-detail">
              ${sparkline(entry.rows, entry.body ? "reps" : "e1rm")}
              <p class="hint">${statMeta(entry)}</p>
              <a class="link" href="#/uebung/${esc(entry.id)}">Übung öffnen →</a>
            </div>`
          : `<div class="ex-stat-detail"><p class="empty">Noch keine Daten. Sobald du diese Übung trainierst, erscheint hier der Verlauf.</p><a class="link" href="#/uebung/${esc(entry.id)}">Übung öffnen →</a></div>`
      }
    </details>`;
  };

  // ---- Muskelverteilung / Cardio der letzten 30 Tage #####################
  const month = new Date(Date.now() - 30 * DAY).toISOString();
  const recentWorkouts = finished.filter((w) => w.finishedAt >= month);
  const muscleSets = new Map();
  let cardioMin = 0;
  for (const w of recentWorkouts) {
    for (const ex of w.exercises || []) {
      const doneSets = (ex.sets || []).filter((s) => s.done);
      if (ex.type === "cardio") {
        for (const s of doneSets) if (s.durationSec) cardioMin += s.durationSec / 60;
        continue;
      }
      const muscle = byId.get(ex.exerciseId)?.muscle;
      if (muscle) muscleSets.set(muscle, (muscleSets.get(muscle) || 0) + doneSets.length);
      for (const s of doneSets) if (s.durationSec) cardioMin += s.durationSec / 60;
    }
  }
  const muscles = [...muscleSets.entries()].sort((a, b) => b[1] - a[1]);
  const maxMuscle = Math.max(1, ...muscles.map(([, n]) => n));

  // ---- Markup ############################################################
  const root = document.createElement("div");
  root.className = "view view-progress";
  root.innerHTML = `
    <div class="section-head"><h2>Fortschritt</h2></div>

    <section class="stat-row">
      <div class="stat"><span class="stat-value">${streak}</span><span class="stat-label">Wochen-Streak ${icon("flame", "icon")}</span></div>
      <div class="stat"><span class="stat-value">${doneThisWeek.length}</span><span class="stat-label">Trainings diese Woche</span></div>
      <div class="stat"><span class="stat-value">${thisVolume > lastVolume ? "+" : ""}${formatVolume(thisVolume - lastVolume)}</span><span class="stat-label">Volumen vs. Vorwoche</span></div>
    </section>

    ${
      streak === 0
        ? `<p class="hint">Starte ein Training – dein Wochen-Streak zählt ab der ersten Session.</p>`
        : ""
    }

    <section>
      <div class="section-head"><h3>Wo du besser wirst</h3><small class="muted">letzte 90 Tage</small></div>
    ${
      top.length
        ? `<div class="list">${top
            .map(
              (im) => `<a class="list-row" href="#/uebung/${esc(im.id)}">
                <div>
                  <strong>${esc(im.name)}</strong>
                  <small class="muted">${esc(formatWeight(im.weight))} kg × ${im.reps} · ${esc(formatDate(im.date))}</small>
                </div>
                <span class="badge">+${esc(formatWeight(im.delta))} kg (${im.pct >= 10 ? Math.round(im.pct) : im.pct.toFixed(1)} %)</span>
              </a>`
            )
            .join("")}</div>`
        : `<p class="empty">Zeigt sich, sobald du dieselbe Übung mehrfach trainierst.</p>`
    }
    </section>

    <section class="ex-stats-section">
      <div class="section-head">
        <h3>Übungsstatistik</h3>
        <small class="muted" id="stat-count"></small>
      </div>
      <label class="search-field">
        ${icon("search")}
        <input class="input" id="stat-search" type="search" placeholder="Übung suchen…" autocomplete="off" />
      </label>
      <div class="chip-row" id="stat-kind">
        <button class="chip is-active" type="button" data-kind="all">Alle</button>
        <button class="chip" type="button" data-kind="weight">Kraft</button>
        <button class="chip" type="button" data-kind="body">Körpergewicht</button>
      </div>
      <label class="stat-toggle">
        <input type="checkbox" id="stat-show-all" />
        <span>Auch ungeübte Übungen anzeigen</span>
      </label>

      <div class="ex-stat-list" id="stat-list">
        ${statEntries.map(statEntry).join("")}
      </div>
      <p class="empty" id="stat-empty" hidden>Keine Übung gefunden.</p>
      <p class="hint">Tippe eine Übung an, um ihren Verlauf zu sehen. Die Steigerung zählt den besten Wert je Kalenderwoche – die Anzahl der Sätze spielt keine Rolle.</p>
    </section>

    <section>
      <div class="section-head"><h3>Körperteile</h3><small class="muted">Sätze, letzte 30 Tage</small></div>
      ${
        muscles.length
          ? `<div class="muscle-bars">${muscles
              .map(
                ([muscle, count]) => `<div class="muscle-row">
                  <span class="muscle-name">${esc(muscleLabel(muscle))}</span>
                  <div class="muscle-track"><div class="muscle-fill" style="width:${Math.round((count / maxMuscle) * 100)}%"></div></div>
                  <span class="mono">${count}</span>
                </div>`
              )
              .join("")}</div>`
          : `<p class="empty">Noch keine Daten.</p>`
      }
    </section>

    ${
      Math.round(cardioMin) > 0
        ? `<section>
      <div class="section-head"><h3>Cardio</h3><small class="muted">letzte 30 Tage</small></div>
      <div class="stat-row"><div class="stat"><span class="stat-value">${Math.round(cardioMin)}</span><span class="stat-label">Minuten gesamt</span></div></div>
    </section>`
        : ""
    }

    <p class="hint">${icon("flame")} Alle Werte bleiben auf deinem Gerät.</p>
  `;

  // ---- Filter der Übungsstatistik ########################################
  const statCards = [...root.querySelectorAll("[data-ex-stat]")];
  const statSearch = root.querySelector("#stat-search");
  const statAll = root.querySelector("#stat-show-all");
  const statCount = root.querySelector("#stat-count");
  const statEmpty = root.querySelector("#stat-empty");
  let statKind = "all";

  const applyStatFilter = () => {
    const q = statSearch.value.trim().toLowerCase();
    const showAll = statAll.checked;
    let visible = 0;
    for (const card of statCards) {
      const trained = card.dataset.trained === "1";
      const body = card.dataset.body === "1";
      const kindOk = statKind === "all" || (statKind === "body" ? body : !body);
      const queryOk = !q || card.dataset.name.includes(q) || card.dataset.muscle.includes(q);
      const ok = (showAll || trained) && kindOk && queryOk;
      card.hidden = !ok;
      if (ok) visible++;
    }
    statCount.textContent = `${visible} ${visible === 1 ? "Übung" : "Übungen"}`;
    statEmpty.hidden = visible > 0;
  };

  statSearch.addEventListener("input", applyStatFilter);
  statAll.addEventListener("change", applyStatFilter);
  root.querySelector("#stat-kind").addEventListener("click", (event) => {
    const chip = event.target.closest("[data-kind]");
    if (!chip) return;
    statKind = chip.dataset.kind;
    root.querySelectorAll("#stat-kind .chip").forEach((c) => c.classList.toggle("is-active", c === chip));
    applyStatFilter();
  });
  applyStatFilter();

  return root;
}
