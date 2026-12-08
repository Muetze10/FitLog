// ============================================================
// panel.js – kompakte Panel-Ansicht für Samsung Seiten-Paneele,
// Splitscreen und schmale Displays. Zeigt nur die aktuelle Übung
// mit großer Satzeingabe und dem sichtbaren Pausen-Timer.
// ============================================================

import * as store from "../store.js";
import { startEmptyWorkout, updateActive } from "../actions.js";
import {
  addSet,
  nextSetSuggestion,
  syncOpenSetWeights,
  updateSet,
} from "../core/workout.js";
import { estimatedOneRM, exerciseHistory, lastCompletedSet, workoutSetCount } from "../core/stats.js";
import { formatDayLabel, formatDuration, formatWeight } from "../core/format.js";
import { muscleLabel } from "../core/validation.js";
import { esc, icon, openModal, onResult, toast } from "../ui.js";
import { ensureRestTimer, setRestPrefs, startRest } from "../rest.js";

function parseNumber(value) {
  const n = Number(String(value ?? "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

export async function renderPanel(ctx) {
  ctx.setTitle("Panel");
  let workout = store.getActiveWorkout();
  const [exercises, finishedWorkouts, defaultRestSec, bumpStepKg, bumpMinReps, restNotifyEnabled, vibrateEnabled] =
    await Promise.all([
      store.listExercises(),
      store.listWorkouts(),
      store.getSetting("defaultRestSec", 0),
      store.getSetting("bumpStepKg", 2.5),
      store.getSetting("bumpMinReps", 12),
      store.getSetting("restNotifyEnabled", true),
      store.getSetting("vibrateEnabled", true),
    ]);
  setRestPrefs({ notify: restNotifyEnabled !== false, vibrate: vibrateEnabled !== false });

  const byId = new Map(exercises.map((e) => [e.id, e]));
  const settings = {
    defaultRestSec: Number(defaultRestSec) > 0 ? Number(defaultRestSec) : 0,
    bumpStepKg: Number(bumpStepKg) > 0 ? Number(bumpStepKg) : 2.5,
    bumpMinReps: Number(bumpMinReps) > 0 ? Math.round(Number(bumpMinReps)) : 12,
  };
  const historyCache = new Map();
  const root = document.createElement("div");
  root.className = "view view-panel";
  document.body.classList.add("panel-mode");

  let selectedId = null;
  let cardioRun = null; // { exerciseId, startAt }
  let tick = null;
  let wakeLock = null;
  let lastFullscreen = false;

  const effectiveRest = (ex) => {
    if (ex?.restSecCustom && ex?.restSec > 0) return ex.restSec;
    if (settings.defaultRestSec > 0) return settings.defaultRestSec;
    return ex?.restSec || 90;
  };

  const historyFor = (id) => {
    if (!historyCache.has(id)) historyCache.set(id, exerciseHistory(finishedWorkouts, id));
    return historyCache.get(id);
  };

  const isCardioEx = (ex) => ex?.type === "cardio" || byId.get(ex?.exerciseId)?.equipment === "cardio";

  function exerciseOpen(ex) {
    if (isCardioEx(ex)) return true;
    if (ex.markedDone) return false;
    const done = ex.sets.filter((s) => s.done).length;
    return ex.sets.some((s) => !s.done) || (ex.targetSets ? done < ex.targetSets : false);
  }

  function selectExercise() {
    if (workout && workout.exercises.some((e) => e.exerciseId === selectedId)) return selectedId;
    const current = workout?.exercises.find((e) => exerciseOpen(e)) || workout?.exercises[0];
    selectedId = current?.exerciseId || null;
    return selectedId;
  }

  function save() {
    updateActive(workout);
  }

  function doneSets(ex) {
    return (ex?.sets || []).filter((s) => s.done).length;
  }

  function planTarget(ex) {
    if (isCardioEx(ex)) return ex.cardioMinutes ? `Ziel ${Math.round(ex.cardioMinutes)} min` : "Cardio";
    const target = ex.targetSets ? `${doneSets(ex)}/${ex.targetSets} Sätze` : `${doneSets(ex)} Sätze`;
    const reps = ex.targetRepsMin ? ` · ${ex.targetRepsMin}${ex.targetRepsMax && ex.targetRepsMax !== ex.targetRepsMin ? `–${ex.targetRepsMax}` : ""} Wdh` : "";
    const weight = ex.targetWeight > 0 ? ` · Ziel ${formatWeight(ex.targetWeight)} kg` : "";
    return `${target}${reps}${weight}`;
  }

  function lastLine(ex) {
    const history = historyFor(ex.exerciseId);
    const last = history[history.length - 1];
    if (!last) return "";
    // Gewertet wird die letzte Wiederholung des letzten Satzes – nicht der
    // schwerste Satz der Einheit.
    const set = lastCompletedSet(history);
    if (byId.get(ex.exerciseId)?.equipment === "koerpergewicht") {
      const grade = set?.grade != null && set.grade !== "" ? ` (Stufe ${set.grade})` : "";
      const reps = Number(set?.reps) || last.bestReps;
      return `<p class="panel-last">${icon("history", "icon")} Letztes Mal <strong>${reps} Wdh${esc(grade)}</strong> · ${esc(formatDayLabel(last.date))}</p>`;
    }
    const weight = formatWeight(Number(set?.weight) || last.bestWeight);
    const reps = Number(set?.reps) || last.bestReps;
    return `<p class="panel-last">${icon("history", "icon")} Letztes Gewicht <strong>${esc(weight)} kg${
      reps ? ` × ${reps}` : ""
    }</strong> · ${esc(formatDayLabel(last.date))}</p>`;
  }

  function checkPersonalRecord(ex, set) {
    if (!set?.done || isCardioEx(ex)) return;
    const history = historyFor(ex.exerciseId);
    if (!history.length) return;
    const info = byId.get(ex.exerciseId);
    if (info?.equipment === "koerpergewicht") {
      const prevBestReps = Math.max(0, ...history.map((h) => h.bestReps));
      if ((Number(set.reps) || 0) > prevBestReps) toast(`Neuer Rekord: ${set.reps} Wiederholungen`);
      return;
    }
    if (!((set.weight || 0) > 0)) return;
    const prevBestWeight = Math.max(0, ...history.map((h) => h.bestWeight));
    const prevBestOneRM = Math.max(0, ...history.map((h) => h.bestOneRM));
    const oneRM = estimatedOneRM(set.weight, set.reps);
    if (set.weight > prevBestWeight) {
      toast(`Neuer Bestwert: ${formatWeight(set.weight)} kg${set.reps ? ` × ${set.reps}` : ""}`);
    } else if ((set.reps || 0) > 0 && oneRM > prevBestOneRM) {
      toast(`Neuer e1RM-Rekord: ${formatWeight(oneRM)} kg`);
    }
  }

  function prefillFor(ex) {
    const history = historyFor(ex.exerciseId);
    const suggestion = nextSetSuggestion(ex, history, ex.targetRepsMin || 8);
    if (ex.progressWeight && ex.progressWeight > 0) suggestion.weight = ex.progressWeight;
    // Körpergewicht: letzte Stufe – zuerst aus dem Training, sonst Historie.
    const lastGrade = [...ex.sets].reverse().find((s) => s.grade !== undefined && s.grade !== null)?.grade;
    if (lastGrade !== undefined) {
      suggestion.grade = lastGrade;
    } else {
      const historyGrade = lastCompletedSet(history)?.grade;
      if (historyGrade !== undefined && historyGrade !== null) suggestion.grade = historyGrade;
    }
    return suggestion;
  }

  function maybeSuggestWeightBump(ex, set) {
    const info = byId.get(ex.exerciseId);
    if (isCardioEx(ex) || info?.equipment === "koerpergewicht") return;
    const threshold = Math.max(settings.bumpMinReps, ex.targetRepsMax || 0);
    if (set.reps <= threshold || set.weight <= 0) return;
    const suggestion = Math.round((set.weight + settings.bumpStepKg) * 100) / 100;
    openModal(
      `<h2 class="modal-title">Gewicht erhöhen?</h2>
       <p class="modal-text">${esc(formatWeight(set.weight))} kg × ${set.reps} geschafft – Zeit für mehr!</p>
       <label class="field"><span>Neues Gewicht (kg)</span>
         <input id="bump-weight" class="input" inputmode="decimal" value="${esc(formatWeight(suggestion))}" /></label>
       <div class="modal-actions">
         <button class="btn btn-ghost" data-close>Behalten</button>
         <button class="btn btn-primary" id="bump-ok">Erhöhen</button>
       </div>`,
      {
        onMount(dialog, closeFn, setResult) {
          onResult(dialog, (value) => {
            if (!value || value <= 0) return;
            ex.progressWeight = value;
            save();
            toast(`Gewicht erhöht auf ${formatWeight(value)} kg`);
            draw();
          });
          const input = dialog.querySelector("#bump-weight");
          input.focus();
          input.select?.();
          dialog.querySelector("#bump-ok").addEventListener("click", () => {
            setResult(parseNumber(input.value));
            closeFn();
          });
        },
      }
    );
  }

  function setRow(ex, set, index, bodyweight) {
    const weightField = bodyweight ? "grade" : "weight";
    const value = bodyweight ? (set.grade ?? "") : formatWeight(set.weight);
    return `<div class="panel-set ${set.done ? "is-done" : ""}" data-idx="${index}">
      <span class="panel-set-idx">${index + 1}</span>
      <input class="input panel-input" inputmode="${bodyweight ? "numeric" : "decimal"}" data-field="${weightField}" value="${value}" aria-label="${bodyweight ? "Stufe" : "Gewicht"}" />
      <span class="panel-set-x">×</span>
      <input class="input panel-input" inputmode="numeric" data-field="reps" value="${set.reps || ""}" aria-label="Wiederholungen" />
      <button class="panel-check" type="button" data-act="toggle" aria-label="Satz abschließen">${icon("check")}</button>
    </div>`;
  }

  function strengthPanel(ex, info) {
    const bodyweight = info?.equipment === "koerpergewicht";
    return `
      <div class="panel-ex-title">
        <div>
          <h2>${esc(info?.name || ex.exerciseId)}</h2>
          <small class="muted">${esc(muscleLabel(info?.muscle))} · ${esc(planTarget(ex))}</small>
        </div>
        ${!exerciseOpen(ex) ? `<span class="panel-done-badge">${icon("check")} erledigt</span>` : ""}
      </div>
      ${lastLine(ex)}
      <div class="panel-sets">
        <div class="panel-set-header"><span>#</span><span>${bodyweight ? "Stufe" : "kg"}</span><span></span><span>Wdh</span><span></span></div>
        ${ex.sets.map((set, i) => setRow(ex, set, i, bodyweight)).join("")}
      </div>
      <div class="panel-actions">
        <button class="btn btn-ghost btn-sm" type="button" data-act="add-set">${icon("plus")} Satz</button>
        <button class="btn btn-ghost btn-sm" type="button" data-act="done-ex">${
          ex.markedDone ? `${icon("close")} Wieder öffnen` : `${icon("check")} Abhaken`
        }</button>
      </div>
    `;
  }

  function cardioPanel(ex, info) {
    const logged = ex.sets.filter((s) => s.done && s.durationSec);
    const running = cardioRun?.exerciseId === ex.exerciseId;
    return `
      <div class="panel-ex-title">
        <div>
          <h2>${esc(info?.name || ex.exerciseId)}</h2>
          <small class="muted">Cardio · ${esc(planTarget(ex))}</small>
        </div>
      </div>
      <div class="panel-cardio">
        <div class="mono" id="panel-cardio">${running ? formatDuration(Math.floor((Date.now() - cardioRun.startAt) / 1000)) : "0:00"}</div>
        <button class="btn ${running ? "btn-danger" : "btn-primary"}" type="button" data-act="cardio-toggle">${running ? "Stopp" : "Start"}</button>
      </div>
      ${
        logged.length
          ? `<div class="set-summary">${logged
              .map((s) => `<span class="set-pill is-done">${esc(formatDuration(s.durationSec))}${s.bpm ? " · " + s.bpm + " BPM" : ""}</span>`)
              .join("")}</div>`
          : ""
      }
    `;
  }

  function exerciseChips() {
    return workout.exercises
      .map((ex) => {
        const info = byId.get(ex.exerciseId);
        const open = exerciseOpen(ex);
        const count = isCardioEx(ex) ? "" : ` ${doneSets(ex)}${ex.targetSets ? `/${ex.targetSets}` : ""}`;
        return `<button class="chip panel-chip ${ex.exerciseId === selectedId ? "is-active" : ""} ${!open ? "is-complete" : ""}" type="button" data-select="${esc(ex.exerciseId)}">
          ${!open ? icon("check", "icon") : ""}${esc(info?.name || ex.exerciseId)}<span class="mono">${count}</span>
        </button>`;
      })
      .join("");
  }

  function draw() {
    if (!workout) {
      root.innerHTML = `
        <section class="panel-empty">
          <div class="empty-icon">${icon("dumbbell")}</div>
          <h2>Kein laufendes Training</h2>
          <p class="muted">Starte ein Training – die Panel-Ansicht zeigt danach immer die aktuelle Übung.</p>
          <button class="btn btn-primary btn-block" id="panel-start">${icon("play")} Training starten</button>
          <a class="btn btn-ghost btn-block" href="#/">Zur Startseite</a>
        </section>`;
      root.querySelector("#panel-start").addEventListener("click", () => startEmptyWorkout());
      return;
    }

    const id = selectExercise();
    const ex = workout.exercises.find((e) => e.exerciseId === id);
    const info = byId.get(ex?.exerciseId);
    const totalTarget = workout.exercises.reduce((sum, item) => {
      if (isCardioEx(item)) return sum;
      return sum + Math.max(doneSets(item), Number(item.targetSets) || item.sets.length || 0);
    }, 0);
    const totalDone = workoutSetCount(workout);
    const currentIndex = workout.exercises.findIndex((e) => e.exerciseId === id);

    root.innerHTML = `
      <header class="panel-head">
        <a class="icon-btn" href="#/training" aria-label="Zur Trainingsansicht">${icon("chevron", "icon back-icon")}</a>
        <div class="panel-head-info">
          <strong>${esc(workout.name)}</strong>
          <span class="muted mono"><span id="panel-elapsed">0:00</span> · ${totalDone}/${totalTarget} Sätze</span>
        </div>
        <button class="icon-btn" type="button" id="panel-full" aria-label="Vollbild">${icon("expand")}</button>
      </header>

      <div class="chip-row panel-chips">${exerciseChips()}</div>

      <section class="card panel-card">
        ${ex ? (isCardioEx(ex) ? cardioPanel(ex, info) : strengthPanel(ex, info)) : `<p class="empty">Keine Übung im Training.</p>`}
      </section>

      <div class="panel-foot">
        <button class="btn btn-ghost btn-sm" type="button" id="panel-prev" ${workout.exercises.length < 2 ? "disabled" : ""}>${icon("up", "icon rotate-270")} Vorher</button>
        <a class="btn btn-primary btn-sm" href="#/training">${icon("check")} Training</a>
        <button class="btn btn-ghost btn-sm" type="button" id="panel-next" ${workout.exercises.length < 2 ? "disabled" : ""}>Nächste ${icon("down", "icon rotate-270")}</button>
      </div>

    `;
    root.querySelector("#panel-full").addEventListener("click", toggleFullscreen);
    root.querySelectorAll("[data-select]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedId = btn.dataset.select;
        draw();
      });
    });
    root.querySelector("#panel-prev").addEventListener("click", () => stepExercise(-1));
    root.querySelector("#panel-next").addEventListener("click", () => stepExercise(1));
    if (currentIndex < 0 && workout.exercises[0]) selectedId = workout.exercises[0].exerciseId;

    if (ex) {
      if (isCardioEx(ex)) wireCardio(ex);
      else wireStrength(ex);
    }
    updateTick();
  }

  function stepExercise(delta) {
    if (!workout?.exercises.length) return;
    const index = workout.exercises.findIndex((e) => e.exerciseId === selectedId);
    const next = (index + delta + workout.exercises.length) % workout.exercises.length;
    selectedId = workout.exercises[next].exerciseId;
    draw();
  }

  function wireStrength(ex) {
    const card = root.querySelector(".panel-card");
    if (!card) return;
    card.querySelectorAll(".panel-set").forEach((row) => {
      const index = Number(row.dataset.idx);
      row.querySelectorAll("[data-field]").forEach((input) => {
        input.addEventListener("change", () => {
          const field = input.dataset.field;
          const value = field === "reps" ? Math.round(parseNumber(input.value)) : parseNumber(input.value);
          updateSet(workout, ex.exerciseId, index, { [field]: value });
          save();
        });
      });
      row.querySelector("[data-act='toggle']").addEventListener("click", () => {
        const wasDone = ex.sets[index].done;
        updateSet(workout, ex.exerciseId, index, { done: !wasDone });
        save();
        if (!wasDone) {
          syncOpenSetWeights(ex, ex.sets[index]);
          checkPersonalRecord(ex, ex.sets[index]);
          startRest(effectiveRest(ex));
        }
        if (!wasDone && !ex.sets.some((s) => !s.done)) maybeSuggestWeightBump(ex, ex.sets[index]);
        // Erledigte Übung: direkt zur nächsten offenen wechseln.
        if (!wasDone && !exerciseOpen(ex)) {
          const next = workout.exercises.find((item) => item.exerciseId !== ex.exerciseId && exerciseOpen(item));
          if (next) {
            selectedId = next.exerciseId;
            toast("Übung geschafft – nächste Übung");
          }
        }
        draw();
      });
    });
    card.querySelector("[data-act='add-set']").addEventListener("click", () => {
      const fill = prefillFor(ex);
      addSet(workout, ex.exerciseId, { weight: fill.weight, reps: fill.reps, grade: fill.grade ?? null });
      save();
      draw();
    });
    card.querySelector("[data-act='done-ex']").addEventListener("click", () => {
      ex.markedDone = !ex.markedDone;
      save();
      if (ex.markedDone) {
        const next = workout.exercises.find((item) => item.exerciseId !== ex.exerciseId && exerciseOpen(item));
        if (next) selectedId = next.exerciseId;
      }
      draw();
    });
  }

  function wireCardio(ex) {
    root.querySelector("[data-act='cardio-toggle']")?.addEventListener("click", () => {
      if (cardioRun && cardioRun.exerciseId === ex.exerciseId) {
        const durationSec = Math.max(1, Math.floor((Date.now() - cardioRun.startAt) / 1000));
        addSet(workout, ex.exerciseId, { done: true, durationSec });
        cardioRun = null;
        save();
        toast(`Cardio geloggt: ${formatDuration(durationSec)}`);
      } else {
        cardioRun = { exerciseId: ex.exerciseId, startAt: Date.now() };
      }
      draw();
    });
  }

  function updateTick() {
    if (!workout) return;
    const elapsed = Math.max(0, Math.floor((Date.now() - new Date(workout.startedAt).getTime()) / 1000));
    const elapsedEl = root.querySelector("#panel-elapsed");
    if (elapsedEl) elapsedEl.textContent = formatDuration(elapsed);
    if (cardioRun) {
      const cardioEl = root.querySelector("#panel-cardio");
      if (cardioEl) cardioEl.textContent = formatDuration(Math.floor((Date.now() - cardioRun.startAt) / 1000));
    }
    if (document.fullscreenElement !== lastFullscreen) lastFullscreen = Boolean(document.fullscreenElement);
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen?.();
    } catch {
      toast("Vollbild wird von diesem Browser nicht unterstützt", "error");
    }
  }

  async function enableWakeLock() {
    try {
      wakeLock = (await navigator.wakeLock?.request?.("screen")) || null;
      wakeLock?.addEventListener?.("release", () => {
        wakeLock = null;
      });
    } catch {
      /* Wake Lock nicht verfügbar (z. B. Desktop) */
    }
  }

  function onVisibility() {
    if (document.visibilityState === "visible" && !wakeLock) enableWakeLock();
  }

  function onStorage(event) {
    if (event.key && event.key !== "fitlog.activeWorkout") return;
    const next = store.getActiveWorkout();
    if (!next) {
      location.hash = "#/";
      return;
    }
    workout = next;
    draw();
  }

  ctx.onUnmount(() => {
    if (tick) clearInterval(tick);
    document.body.classList.remove("panel-mode");
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("storage", onStorage);
    try {
      wakeLock?.release?.();
    } catch {
      /* egal */
    }
  });

  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("storage", onStorage);
  enableWakeLock();
  ensureRestTimer({ large: true });
  tick = setInterval(updateTick, 1000);

  draw();
  return root;
}
