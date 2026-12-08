// ============================================================
// workout.js – reine Logik rund um ein laufendes Training.
// ============================================================

import { parseOptionalNumber, normalizeSetup, normalizeBlock } from "./blocks.js";
import { lastCompletedSet } from "./stats.js";

/**
 * Erzeugt ein neues, leeres Training (optional aus einem Plan).
 * Robust gegen unvollständige Blöcke: fehlende Felder werden ergänzt.
 */
export function createWorkout({ id, name, planId = null, exercises = [], startedAt = new Date() }) {
  if (!id) throw new Error("createWorkout braucht eine id");
  return {
    id,
    name: name || "Freies Training",
    planId,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: null,
    notes: "",
    exercises: exercises.map((e) => {
      const block = normalizeBlock(e);
      return {
        exerciseId: block.exerciseId,
        // Bereits angelegte (vorgesehene) Reihen aus dem Plan mitnehmen.
        sets: Array.isArray(e?.sets) ? e.sets : [],
        targetSets: block.sets ?? null,
        targetRepsMin: block.repsMin ?? null,
        targetRepsMax: block.repsMax ?? null,
        restSec: block.restSec ?? null,
        type: block.type,
        targetWeight: block.targetWeight,
        grip: block.grip,
        superset: block.superset ?? null,
        setup: block.setup,
        setupText: block.setupText,
        note: block.note,
        cardioMinutes: block.cardioMinutes,
        cardioTargetBpm: block.cardioTargetBpm,
      };
    }),
  };
}

/** Fügt eine Übung hinzu, falls sie nicht schon enthalten ist. */
export function addExercise(workout, exerciseId, targets = {}) {
  if (workout.exercises.some((e) => e.exerciseId === exerciseId)) return workout;
  const block = normalizeBlock({ exerciseId, ...targets });
  workout.exercises.push({
    exerciseId,
    sets: [],
    targetSets: block.sets ?? null,
    targetRepsMin: block.repsMin ?? null,
    targetRepsMax: block.repsMax ?? null,
    restSec: block.restSec ?? null,
    type: block.type,
    targetWeight: block.targetWeight,
    grip: block.grip,
    setup: block.setup,
    setupText: block.setupText,
    note: block.note,
    cardioMinutes: block.cardioMinutes,
    cardioTargetBpm: block.cardioTargetBpm,
  });
  return workout;
}

/** Entfernt eine Übung samt Sätzen. */
export function removeExercise(workout, exerciseId) {
  workout.exercises = workout.exercises.filter((e) => e.exerciseId !== exerciseId);
  return workout;
}

/** Legt einen neuen Satz an (noch nicht abgeschlossen). Cardio-Sätze können Dauer/BPM mitführen, Bodyweight eine Stufe. */
export function addSet(workout, exerciseId, { weight = 0, reps = 0, done = false, durationSec = null, bpm = null, grade = null } = {}) {
  const ex = workout.exercises.find((e) => e.exerciseId === exerciseId);
  if (!ex) return null;
  const set = { weight: Number(weight) || 0, reps: Number(reps) || 0, done: Boolean(done) };
  const duration = parseOptionalNumber(durationSec);
  if (duration !== null) set.durationSec = Math.round(duration);
  const targetBpm = parseOptionalNumber(bpm);
  if (targetBpm !== null) set.bpm = Math.round(targetBpm);
  const gradeVal = parseOptionalNumber(grade);
  if (gradeVal !== null) set.grade = Math.round(gradeVal);
  ex.sets.push(set);
  return set;
}

/** Ändert einen Satz per Index. */
export function updateSet(workout, exerciseId, index, patch) {
  const ex = workout.exercises.find((e) => e.exerciseId === exerciseId);
  if (!ex || !ex.sets[index]) return null;
  const set = ex.sets[index];
  if ("weight" in patch) set.weight = Math.max(0, Number(patch.weight) || 0);
  if ("grade" in patch) {
    const grade = parseOptionalNumber(patch.grade);
    if (grade === null) delete set.grade;
    else set.grade = Math.round(Math.max(0, grade));
  }
  if ("reps" in patch) set.reps = Math.max(0, Math.round(Number(patch.reps) || 0));
  if ("done" in patch) set.done = Boolean(patch.done);
  if ("durationSec" in patch) {
    const duration = parseOptionalNumber(patch.durationSec);
    if (duration === null) delete set.durationSec;
    else set.durationSec = Math.round(duration);
  }
  if ("bpm" in patch) {
    const targetBpm = parseOptionalNumber(patch.bpm);
    if (targetBpm === null) delete set.bpm;
    else set.bpm = Math.round(targetBpm);
  }
  return set;
}

/** Entfernt einen Satz per Index. */
export function removeSet(workout, exerciseId, index) {
  const ex = workout.exercises.find((e) => e.exerciseId === exerciseId);
  if (!ex) return;
  ex.sets.splice(index, 1);
}

/** Beendet das Training; liefert eine Kopie mit finishedAt. */
export function finishWorkout(workout, now = new Date()) {
  return { ...workout, finishedAt: new Date(now).toISOString() };
}

/**
 * Vorschlag für den nächsten Satz einer Übung: das Gewicht der letzten
 * Wiederholung des letzten Satzes aus früheren Trainings (nicht der schwerste
 * Satz). `history` ist exerciseHistory() (aufsteigend sortiert).
 */
export function suggestNextSet(history, fallbackReps = 8) {
  const last = history?.[history.length - 1];
  if (!last) return { weight: 0, reps: fallbackReps };
  const set = lastCompletedSet(history);
  const weight = Number(set ? set.weight : last.bestWeight) || 0;
  const reps = Number(set ? set.reps : last.bestReps) || fallbackReps;
  return { weight, reps };
}

/**
 * Vorschlag für den nächsten Satz in der Trainingsansicht:
 * 1. letzter ABGESCHLOSSENER Satz dieses Trainings (sein Gewicht wurde
 *    bewusst gewählt und ist damit das aktuellste „letzte Gewicht"),
 * 2. letzte offene, vorbefüllte Reihe (z. B. aus dem Plan),
 * 3. zuletzt gefahrenes Gewicht aus der Historie,
 * 4. Ziel-Gewicht aus dem Plan (targetWeight),
 * 5. sonst Fallback.
 */
export function nextSetSuggestion(ex, history = [], fallbackReps = 8) {
  const sets = ex?.sets || [];
  const usable = (s) => (Number(s?.weight) || 0) > 0 || (Number(s?.reps) || 0) > 0;
  for (let i = sets.length - 1; i >= 0; i--) {
    const s = sets[i];
    if (s.done && usable(s)) {
      return { weight: Number(s.weight) || 0, reps: Number(s.reps) || ex?.targetRepsMin || fallbackReps };
    }
  }
  for (let i = sets.length - 1; i >= 0; i--) {
    const s = sets[i];
    if (!s.done && usable(s)) {
      return { weight: Number(s.weight) || 0, reps: Number(s.reps) || ex?.targetRepsMin || fallbackReps };
    }
  }
  // Historie vor dem Plan-Ziel: die Reihe füllt sich mit dem Wert, der zuletzt
  // wirklich trainiert wurde (letzte Wiederholung des letzten Satzes).
  const fromHistory = suggestNextSet(history, 0);
  if (fromHistory.weight > 0) {
    return { weight: fromHistory.weight, reps: fromHistory.reps || ex?.targetRepsMin || fallbackReps };
  }
  const targetWeight = Number(ex?.targetWeight) || 0;
  if (targetWeight > 0) return { weight: targetWeight, reps: ex?.targetRepsMin || fallbackReps };
  return { weight: 0, reps: fromHistory.reps || ex?.targetRepsMin || fallbackReps };
}

/**
 * Basis-Gewicht für noch offene Reihen übernehmen: Der zuletzt abgeschlossene
 * Satz gilt für alle offenen, unangetasteten Sätze (Vorausfüllung aus Historie
 * bzw. Plan-Ziel bzw. leere Felder) – die Anzahl der geplanten Sätze spielt keine Rolle.
 * Benutzerdefinierte Werte in offenen Reihen bleiben unangetastet.
 * Rückgabe: Indizes der geänderten Reihen (für die Feld-Aktualisierung).
 */
export function syncOpenSetWeights(ex, baseSet) {
  const sets = ex?.sets || [];
  const base = Number(baseSet?.weight) || 0;
  if (!(base > 0)) return [];
  const targetWeight = Number(ex?.targetWeight) || 0;
  // Anfangsgewicht der Reihen: Vorausfüllung aus Historie (bzw. Plan-Ziel).
  // Reihen, die noch darauf stehen, gelten als unangetastet.
  const startWeight = Number(ex?.startWeight) || 0;
  const changed = [];
  sets.forEach((s, i) => {
    if (s.done) return;
    const weight = Number(s.weight) || 0;
    const untouched =
      weight === 0 || (startWeight > 0 && weight === startWeight) || (targetWeight > 0 && weight === targetWeight);
    if (untouched && (Number(s.reps) || 0) === 0) {
      s.weight = base;
      changed.push(i);
    }
  });
  return changed;
}

/**
 * Geräte-Einstellungen einer Trainings-Übung ändern:
 * `grip`/`setupText` als Freitext, Sitzzahl/Winkel/Polster/Fußstütze
 * als Schlüssel direkt im Patch (z. B. { sitz: 8 }).
 */
export function updateExerciseSetup(workout, exerciseId, patch = {}) {
  const ex = workout.exercises.find((e) => e.exerciseId === exerciseId);
  if (!ex) return null;
  if (!ex.setup) ex.setup = normalizeSetup(ex.setup);
  if ("grip" in patch) ex.grip = String(patch.grip || "").trim();
  if ("setupText" in patch) ex.setupText = String(patch.setupText || "").trim();
  if ("note" in patch) ex.note = String(patch.note || "").trim();
  const setupPatch = {};
  for (const key of ["sitz", "winkel", "polster", "fuss"]) {
    if (key in patch) setupPatch[key] = parseOptionalNumber(patch[key]);
  }
  if (Object.keys(setupPatch).length) ex.setup = normalizeSetup({ ...ex.setup, ...setupPatch });
  return ex;
}

/** Kurztext für ein Training: "3 Übungen · 12 Sätze · 4.520 kg" */
export function workoutSummaryLine(workout, extra = {}) {
  const exercises = (workout?.exercises || []).filter((e) => (e.sets || []).length);
  const sets = (workout?.exercises || []).reduce(
    (n, e) => n + (e.sets || []).filter((s) => s.done).length,
    0
  );
  const parts = [`${exercises.length} ${exercises.length === 1 ? "Übung" : "Übungen"}`, `${sets} ${sets === 1 ? "Satz" : "Sätze"}`];
  if (extra.volume) parts.push(extra.volume);
  return parts.join(" · ");
}
