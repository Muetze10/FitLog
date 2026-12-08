import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addExercise,
  addSet,
  createWorkout,
  finishWorkout,
  nextSetSuggestion,
  removeExercise,
  removeSet,
  suggestNextSet,
  syncOpenSetWeights,
  updateExerciseSetup,
  updateSet,
  workoutSummaryLine,
} from "../js/core/workout.js";

test("createWorkout erzeugt ein leeres Training mit Zielwerten", () => {
  const w = createWorkout({
    id: "w1",
    name: "Ganzkörper",
    planId: "plan-1",
    exercises: [{ exerciseId: "bank", sets: 4, repsMin: 6, repsMax: 8, restSec: 180 }],
    startedAt: "2026-10-21T10:00:00.000Z",
  });
  assert.equal(w.id, "w1");
  assert.equal(w.name, "Ganzkörper");
  assert.equal(w.finishedAt, null);
  assert.equal(w.startedAt, "2026-10-21T10:00:00.000Z");
  assert.equal(w.exercises[0].targetSets, 4);
  assert.deepEqual(w.exercises[0].sets, []);
});

test("createWorkout übernimmt den Superset-Schlüssel in die Übung", () => {
  const w = createWorkout({
    id: "w1",
    exercises: [
      { exerciseId: "kabel-curls", sets: 3, superset: "A" },
      { exerciseId: "trizepsdruecken-kabel", sets: 3 },
    ],
  });
  assert.equal(w.exercises[0].superset, "A");
  assert.equal(w.exercises[1].superset, null);
});

test("createWorkout verlangt eine id", () => {
  assert.throws(() => createWorkout({ name: "x" }), /id/);
});

test("createWorkout übernimmt Einstellungen, Griff und Cardio-Ziele", () => {
  const w = createWorkout({
    id: "w1",
    exercises: [
      {
        exerciseId: "beinpresse",
        sets: 4,
        repsMin: 8,
        repsMax: 10,
        restSec: 120,
        targetWeight: 71,
        grip: "Breiter Griff",
        setup: { sitz: 8, winkel: 2 },
        note: "Aus dem Plan",
      },
      { exerciseId: "crosstrainer", type: "cardio", cardioMinutes: 20, cardioTargetBpm: 160 },
    ],
  });
  const beinpresse = w.exercises[0];
  assert.equal(beinpresse.targetWeight, 71);
  assert.equal(beinpresse.grip, "Breiter Griff");
  assert.deepEqual(beinpresse.setup, { sitz: 8, winkel: 2, polster: null, fuss: null });
  assert.equal(beinpresse.type, "kraft");
  const cardio = w.exercises[1];
  assert.equal(cardio.type, "cardio");
  assert.equal(cardio.cardioMinutes, 20);
  assert.equal(cardio.cardioTargetBpm, 160);
});

test("createWorkout übersteht unvollständige Blöcke", () => {
  const w = createWorkout({ id: "w1", exercises: [null, {}, { exerciseId: "bank" }] });
  assert.equal(w.exercises.length, 3);
  for (const ex of w.exercises) {
    assert.deepEqual(ex.sets, []);
    assert.ok("targetSets" in ex && "restSec" in ex && "setup" in ex && "grip" in ex);
  }
});

test("createWorkout nutzt Standardname", () => {
  const w = createWorkout({ id: "w1" });
  assert.equal(w.name, "Freies Training");
});

test("addExercise ist idempotent", () => {
  const w = createWorkout({ id: "w1" });
  addExercise(w, "bank");
  addExercise(w, "bank");
  assert.equal(w.exercises.length, 1);
  addExercise(w, "kniebeugen", { sets: 3, repsMin: 5, repsMax: 8 });
  assert.equal(w.exercises.length, 2);
  assert.equal(w.exercises[1].targetSets, 3);
});

test("Sätze hinzufügen, ändern, entfernen", () => {
  const w = createWorkout({ id: "w1", exercises: [{ exerciseId: "bank" }] });
  addSet(w, "bank", { weight: 80, reps: 10 });
  const set = w.exercises[0].sets[0];
  assert.deepEqual(set, { weight: 80, reps: 10, done: false });

  updateSet(w, "bank", 0, { weight: 82.5, reps: 8, done: true });
  assert.deepEqual(w.exercises[0].sets[0], { weight: 82.5, reps: 8, done: true });

  updateSet(w, "bank", 0, { weight: -20, reps: -5 });
  assert.equal(w.exercises[0].sets[0].weight, 0);
  assert.equal(w.exercises[0].sets[0].reps, 0);

  removeSet(w, "bank", 0);
  assert.equal(w.exercises[0].sets.length, 0);
});

test("Bodyweight-Stufe über grade-Feld (addSet/updateSet)", () => {
  const w = createWorkout({ id: "w1", exercises: [{ exerciseId: "crunch" }] });

  addSet(w, "crunch", { weight: 0, reps: 15, grade: 3 });
  let set = w.exercises[0].sets[0];
  assert.deepEqual(set, { weight: 0, reps: 15, done: false, grade: 3 });

  updateSet(w, "crunch", 0, { grade: 4 });
  assert.equal(w.exercises[0].sets[0].grade, 4);

  updateSet(w, "crunch", 0, { grade: "" });
  assert.equal("grade" in w.exercises[0].sets[0], false);

  // Negative/nicht-numerische Werte werden verworfen (Feld bleibt leer).
  updateSet(w, "crunch", 0, { grade: -1 });
  assert.equal("grade" in w.exercises[0].sets[0], false);
});

test("createWorkout übernimmt bereits angelegte Reihen", () => {
  const rows = [{ weight: 40, reps: 0, done: false }];
  const w = createWorkout({ id: "w1", exercises: [{ exerciseId: "a", sets: rows }] });
  assert.deepEqual(w.exercises[0].sets, rows);
});

test("Planstart-Kette: Zielsätze (4) bleiben erhalten, Reihen passen zur Zielzahl", () => {
  // Abbild von actions.startPlan: Blöcke erst normalisieren (Zahlen!),
  // dann Reihen anlegen. Die Reihen dürfen nicht als Satzanzahl interpretiert
  // werden (früher: Number([4 Reihen]) = NaN → falsch 3).
  const block = { exerciseId: "beinpresse", sets: 4, repsMin: 8, repsMax: 10, restSec: 90, targetWeight: 71 };
  const w = createWorkout({ id: "w1", exercises: [block] });
  const count = Math.max(1, Math.round(Number(w.exercises[0].targetSets) || 1));
  for (let i = 0; i < count; i++) {
    w.exercises[0].sets.push({ weight: w.exercises[0].targetWeight, reps: 0, done: false });
  }
  assert.equal(w.exercises[0].targetSets, 4);
  assert.equal(w.exercises[0].sets.length, 4);
  assert.deepEqual(w.exercises[0].sets[0], { weight: 71, reps: 0, done: false });
});

test("updateSet/removeSet auf unbekannte Übung ist harmlos", () => {
  const w = createWorkout({ id: "w1" });
  assert.equal(addSet(w, "gibt-es-nicht"), null);
  assert.equal(updateSet(w, "gibt-es-nicht", 0, { weight: 1 }), null);
  removeSet(w, "gibt-es-nicht", 0);
});

test("removeExercise entfernt Übung und Sätze", () => {
  const w = createWorkout({ id: "w1", exercises: [{ exerciseId: "bank" }] });
  addSet(w, "bank", { weight: 80, reps: 10, done: true });
  removeExercise(w, "bank");
  assert.equal(w.exercises.length, 0);
});

test("finishWorkout setzt finishedAt, ohne das Original zu verändern", () => {
  const w = createWorkout({ id: "w1" });
  const done = finishWorkout(w, "2026-10-21T11:00:00.000Z");
  assert.equal(done.finishedAt, "2026-10-21T11:00:00.000Z");
  assert.equal(w.finishedAt, null);
});

test("suggestNextSet nutzt den letzten Verlauf", () => {
  assert.deepEqual(suggestNextSet([], 8), { weight: 0, reps: 8 });
  const history = [{ bestWeight: 85, bestReps: 6 }];
  assert.deepEqual(suggestNextSet(history, 8), { weight: 85, reps: 6 });
});

test("nextSetSuggestion: letzter Satz vor Historie vor Plan-Ziel", () => {
  const ex = { sets: [], targetWeight: 71, targetRepsMin: 8 };
  // Die Historie schlägt das Plan-Ziel: die Reihen füllen sich mit dem
  // zuletzt trainierten Gewicht.
  assert.deepEqual(nextSetSuggestion(ex, [{ bestWeight: 65, bestReps: 10 }]), { weight: 65, reps: 10 });
  ex.sets.push({ weight: 71, reps: 9, done: true });
  assert.deepEqual(nextSetSuggestion(ex, [{ bestWeight: 65, bestReps: 10 }]), { weight: 71, reps: 9 });
  assert.deepEqual(nextSetSuggestion({ sets: [] }, [{ bestWeight: 50, bestReps: 12 }]), { weight: 50, reps: 12 });
  // Ohne Historie gilt das Plan-Ziel, sonst der Fallback.
  assert.deepEqual(nextSetSuggestion({ sets: [], targetWeight: 71, targetRepsMin: 8 }, []), { weight: 71, reps: 8 });
  assert.deepEqual(nextSetSuggestion({ sets: [] }, []), { weight: 0, reps: 8 });
});

test("suggestNextSet/nextSetSuggestion: letzter Satz statt schwerstem Satz", () => {
  const history = [
    {
      bestWeight: 80,
      bestReps: 5,
      sets: [
        { weight: 80, reps: 5, done: true },
        { weight: 75, reps: 8, done: true },
        { weight: 70, reps: 10, done: true },
      ],
    },
  ];
  assert.deepEqual(suggestNextSet(history, 8), { weight: 70, reps: 10 });
  assert.deepEqual(nextSetSuggestion({ sets: [] }, history), { weight: 70, reps: 10 });
});

test("nextSetSuggestion: letzter abgeschlossener Satz schlägt offene Reihen", () => {
  // Reihen aus dem Plan (71, offen) plus ein bewusst gewählter Satz (80, done):
  // ein neuer Satz nimmt das letzte GEWÄHLTE Gewicht, nicht die offene Reihe.
  const ex = {
    sets: [
      { weight: 71, reps: 0, done: false },
      { weight: 80, reps: 8, done: true },
      { weight: 71, reps: 0, done: false },
    ],
    targetWeight: 71,
    targetRepsMin: 8,
  };
  assert.deepEqual(nextSetSuggestion(ex, []), { weight: 80, reps: 8 });
  // Nach dem Abhaken des letzten Satzes gilt weiterhin dessen Gewicht.
  ex.sets[2] = { weight: 80, reps: 7, done: true };
  assert.deepEqual(nextSetSuggestion(ex, []), { weight: 80, reps: 7 });
});

test("syncOpenSetWeights: letzter erreichter Satz wird Basis für offene Reihen", () => {
  const ex = {
    targetWeight: 40,
    sets: [
      { weight: 40, reps: 0, done: false },
      { weight: 40, reps: 0, done: false },
      { weight: 40, reps: 0, done: false },
    ],
  };
  // Satz 2 mit eigenem Gewicht abschließen → Satz 1 und 3 erben 42.
  ex.sets[1] = { weight: 42, reps: 10, done: true };
  assert.deepEqual(syncOpenSetWeights(ex, ex.sets[1]), [0, 2]);
  assert.equal(ex.sets[0].weight, 42);
  assert.equal(ex.sets[2].weight, 42);
  // Bereits geänderte Reihen bleiben unangetastet.
  ex.sets.push({ weight: 45, reps: 0, done: false });
  assert.deepEqual(syncOpenSetWeights(ex, ex.sets[1]), []);
  assert.equal(ex.sets[3].weight, 45);
});

test("syncOpenSetWeights: ohne Basis-Gewicht keine Änderung", () => {
  const ex = { targetWeight: 40, sets: [{ weight: 40, reps: 0, done: false }] };
  assert.deepEqual(syncOpenSetWeights(ex, { weight: 0, reps: 0, done: true }), []);
  assert.deepEqual(syncOpenSetWeights(ex, null), []);
  assert.equal(ex.sets[0].weight, 40);
});

test("syncOpenSetWeights: Reihen auf dem Anfangsgewicht erben das neue Gewicht", () => {
  // Plan-Ziel 60 kg, vorbefüllt mit dem zuletzt gefahrenen 65 kg.
  const ex = {
    targetWeight: 60,
    startWeight: 65,
    sets: [
      { weight: 65, reps: 0, done: false },
      { weight: 65, reps: 0, done: false },
    ],
  };
  ex.sets[0] = { weight: 70, reps: 8, done: true };
  assert.deepEqual(syncOpenSetWeights(ex, ex.sets[0]), [1]);
  assert.equal(ex.sets[1].weight, 70);
  // Bewusst individuell gesetzte Reihen bleiben unangetastet.
  ex.sets.push({ weight: 55, reps: 0, done: false });
  assert.deepEqual(syncOpenSetWeights(ex, ex.sets[0]), []);
  assert.equal(ex.sets[2].weight, 55);
});

test("addSet und updateSet vertragen Cardio-Dauer und BPM", () => {
  const w = createWorkout({ id: "w1" });
  addExercise(w, "crosstrainer", { type: "cardio", cardioMinutes: 20, cardioTargetBpm: 160 });
  const set = addSet(w, "crosstrainer", { done: true, durationSec: 1250, bpm: 158 });
  assert.deepEqual(set, { weight: 0, reps: 0, done: true, durationSec: 1250, bpm: 158 });
  updateSet(w, "crosstrainer", 0, { bpm: 162 });
  assert.equal(w.exercises[0].sets[0].bpm, 162);
  updateSet(w, "crosstrainer", 0, { durationSec: "" });
  assert.equal("durationSec" in w.exercises[0].sets[0], false);
});

test("updateExerciseSetup ändert Griff und Geräte-Einstellungen", () => {
  const w = createWorkout({ id: "w1" });
  addExercise(w, "beinpresse");
  updateExerciseSetup(w, "beinpresse", { sitz: "8", winkel: "2", grip: "Breiter Griff", setupText: "Polster gerade" });
  const ex = w.exercises[0];
  assert.deepEqual(ex.setup, { sitz: 8, winkel: 2, polster: null, fuss: null });
  assert.equal(ex.grip, "Breiter Griff");
  updateExerciseSetup(w, "beinpresse", { winkel: "" });
  assert.equal(ex.setup.winkel, null);
  assert.equal(updateExerciseSetup(w, "fehlt", { sitz: 1 }), null);
});

test("workoutSummaryLine zählt Übungen und Sätze", () => {
  const w = createWorkout({ id: "w1", exercises: [{ exerciseId: "bank" }, { exerciseId: "kniebeugen" }] });
  addSet(w, "bank", { weight: 80, reps: 10, done: true });
  addSet(w, "kniebeugen", { weight: 100, reps: 5, done: false });
  const line = workoutSummaryLine(w, { volume: "800 kg" });
  assert.match(line, /2 Übungen/);
  assert.match(line, /1 Satz\b/);
  assert.match(line, /800 kg/);
});
