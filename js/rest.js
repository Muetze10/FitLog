// ============================================================
// rest.js – gemeinsamer Pausen-Timer für Trainings- und Panel-Ansicht.
// Der Countdown läuft als Endzeitpunkt weiter, auch wenn die Sicht
// wechselt oder das Gerät den Tab kurz drosselt. Die Leiste zeigt einen
// leerlaufenden Balken und bleibt nach dem Ende noch kurz sichtbar.
// ============================================================

import { icon, toast } from "./ui.js";
import { formatDuration } from "./core/format.js";

const NOTIFICATION_TAG = "fitlog-rest";
/** Wie lange „Pause vorbei“ nach Ablauf sichtbar bleibt. */
const OVER_VISIBLE_MS = 8000;

let endAt = 0; // Epoch ms oder 0
let totalMs = 0;
let justEndedAt = 0; // Epoch ms, solange „Pause vorbei“ angezeigt wird
let ticker = null;
let notifyTicker = null;
let prefs = { notify: true, vibrate: true };

export function setRestPrefs(next = {}) {
  prefs = { notify: next.notify !== false, vibrate: next.vibrate !== false };
}

// ---- Benachrichtigungen ----------------------------------------------------

function registration() {
  return navigator.serviceWorker?.getRegistration?.() ?? null;
}

async function ensureNotificationPermission() {
  if (!("Notification" in window) || Notification.permission === "denied") return false;
  if (Notification.permission === "default") {
    try {
      if ((await Notification.requestPermission()) !== "granted") return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function showNotification(body, { final = false } = {}) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const reg = await registration();
    await reg?.showNotification?.("FitLog – Pause", {
      tag: NOTIFICATION_TAG,
      renotify: true,
      requireInteraction: false,
      silent: !final,
      vibrate: final && prefs.vibrate ? [300] : undefined,
      body,
      icon: "./icons/icon-192.png",
    });
  } catch {
    /* Benachrichtigungen nicht verfügbar – In-App-Timer läuft trotzdem */
  }
}

async function closeNotifications() {
  try {
    const reg = await registration();
    const notes = await reg?.getNotifications?.({ tag: NOTIFICATION_TAG });
    notes?.forEach((n) => n.close());
  } catch {
    /* egal */
  }
}

function startNotificationCountdown(seconds) {
  if (!prefs.notify) return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  stopNotificationCountdown();
  const stopAt = Date.now() + seconds * 1000;
  notifyTicker = setInterval(() => {
    const left = Math.ceil((stopAt - Date.now()) / 1000);
    if (left <= 0) {
      clearInterval(notifyTicker);
      notifyTicker = null;
      showNotification("Pause vorbei – nächster Satz", { final: true });
    } else {
      showNotification(`Noch ${formatDuration(left)}`);
    }
  }, 1000);
  showNotification(`Noch ${formatDuration(seconds)}`);
}

function stopNotificationCountdown() {
  if (notifyTicker) clearInterval(notifyTicker);
  notifyTicker = null;
}

// ---- Countdown -------------------------------------------------------------

function finishRest() {
  endAt = 0;
  totalMs = 0;
  justEndedAt = Date.now();
  stopNotificationCountdown();
  toast("Pause vorbei – nächster Satz");
  try {
    if (prefs.vibrate) navigator.vibrate?.(300);
  } catch {
    /* nicht unterstützt */
  }
  drawRestBar();
  setTimeout(() => {
    if (justEndedAt && Date.now() - justEndedAt >= OVER_VISIBLE_MS - 50) {
      justEndedAt = 0;
      drawRestBar();
    }
  }, OVER_VISIBLE_MS);
}

export function startRest(seconds) {
  const sec = Number(seconds) || 0;
  if (sec <= 0) return;
  ensureRestTimer();
  justEndedAt = 0;
  endAt = Date.now() + sec * 1000;
  totalMs = sec * 1000;
  if (ticker) clearInterval(ticker);
  ticker = setInterval(() => {
    if (endAt && Date.now() >= endAt) {
      clearInterval(ticker);
      ticker = null;
      finishRest();
    }
    drawRestBar();
  }, 250);
  drawRestBar();
  // Erlaubnis erst beim ersten Start per User-Geste einholen.
  ensureNotificationPermission().then((granted) => {
    if (granted) startNotificationCountdown(sec);
  });
}

export function extendRest(seconds) {
  const sec = Number(seconds) || 0;
  if (sec <= 0) return;
  if (endAt) {
    endAt += sec * 1000;
    totalMs += sec * 1000;
    drawRestBar();
  } else {
    startRest(sec);
  }
}

/** Beendet die Pause sofort (ohne „Pause vorbei“-Meldung). */
export function skipRest() {
  if (endAt) endAt = 0;
  totalMs = 0;
  justEndedAt = 0;
  if (ticker) clearInterval(ticker);
  ticker = null;
  stopNotificationCountdown();
  closeNotifications();
  drawRestBar();
}

// ---- Darstellung -----------------------------------------------------------

export function restTimerMarkup({ large = false } = {}) {
  return `<div class="rest-timer${large ? " is-large" : ""}" id="rest-bar" hidden role="timer" aria-live="polite">
    <div class="rest-timer-row">
      <span class="rest-timer-label">${icon("clock")} <span>Pause</span></span>
      <strong class="mono rest-time" id="rest-time">0:00</strong>
      <button class="btn btn-ghost btn-sm" type="button" id="rest-add">+30 s</button>
      <button class="btn btn-ghost btn-sm" type="button" id="rest-skip">Überspringen</button>
    </div>
    <div class="rest-track" aria-hidden="true"><div class="rest-fill" id="rest-fill"></div></div>
  </div>`;
}

/**
 * Legt die Leiste einmalig in den globalen Portal-Container (index.html).
 * So bleibt der Timer auch sichtbar, wenn die Sicht wechselt – und die
 * Animation der Sicht kann `position: fixed` nicht mehr verschieben.
 */
export function ensureRestTimer({ large } = {}) {
  const host = document.getElementById("rest-portal");
  if (!host) return null;
  let bar = host.querySelector("#rest-bar");
  if (!bar) {
    host.innerHTML = restTimerMarkup({ large: large === true });
    bar = host.querySelector("#rest-bar");
    host.querySelector("#rest-add")?.addEventListener("click", () => extendRest(30));
    host.querySelector("#rest-skip")?.addEventListener("click", () => skipRest());
  }
  // Nur umschalten, wenn die Ansicht es ausdrücklich vorgibt. `startRest()`
  // ruft ohne Argument auf und darf die große Panel-Leiste nicht verkleinern.
  if (typeof large === "boolean") bar?.classList.toggle("is-large", large);
  drawRestBar();
  return bar;
}

function drawRestBar() {
  const bar = document.getElementById("rest-bar");
  if (!bar) return;
  const now = Date.now();
  const timeEl = bar.querySelector("#rest-time");
  const fillEl = bar.querySelector("#rest-fill");
  const labelEl = bar.querySelector(".rest-timer-label span");

  if (endAt) {
    const leftMs = Math.max(0, endAt - now);
    bar.hidden = false;
    bar.classList.remove("is-over");
    if (timeEl) timeEl.textContent = formatDuration(Math.ceil(leftMs / 1000));
    if (fillEl) fillEl.style.width = `${Math.max(0, Math.min(100, (leftMs / Math.max(1, totalMs)) * 100))}%`;
    if (labelEl) labelEl.textContent = "Pause";
    return;
  }

  if (justEndedAt && now - justEndedAt < OVER_VISIBLE_MS) {
    bar.hidden = false;
    bar.classList.add("is-over");
    if (timeEl) timeEl.textContent = "Fertig";
    if (fillEl) fillEl.style.width = "0%";
    if (labelEl) labelEl.textContent = "Pause vorbei";
    return;
  }

  if (justEndedAt) justEndedAt = 0;
  bar.hidden = true;
  bar.classList.remove("is-over");
}
