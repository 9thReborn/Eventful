// Door check-in page. Plain browser JavaScript, no build step.
// Flow: QR code -> phone camera opens /checkin?code=EVT1... -> this page checks it in.
"use strict";

const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
    } catch {
      /* private mode */
    }
  },
};

// ---- Auth: access token in memory + storage, refreshed with the rotating refresh token ----
async function login(email, password) {
  const res = await fetch("/api/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error?.message || "Sign-in failed");
  if (body.data.user.role !== "creator")
    throw new Error("Only event creators can check tickets in.");
  saveSession(body.data.user.name, body.data.tokens);
}

function saveSession(name, tokens) {
  if (name) store.set("checkin.name", name);
  store.set("checkin.access", tokens.accessToken);
  store.set("checkin.refresh", tokens.refreshToken);
}

function clearSession() {
  ["checkin.name", "checkin.access", "checkin.refresh"].forEach((k) =>
    store.set(k, null),
  );
}

async function refreshSession() {
  const refreshToken = store.get("checkin.refresh");
  if (!refreshToken) return false;
  const res = await fetch("/api/v1/auth/refresh", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refreshToken }),
  });
  if (!res.ok) return false;
  saveSession(null, (await res.json()).data);
  return true;
}

/** fetch with the access token; on 401, refresh once and retry. */
async function api(path, options = {}) {
  const call = () =>
    fetch(path, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${store.get("checkin.access")}`,
        ...options.headers,
      },
    });
  let res = await call();
  if (res.status === 401 && (await refreshSession())) res = await call();
  if (res.status === 401) {
    clearSession();
    showLogin();
    throw new Error("Session expired, please sign in again.");
  }
  return res;
}

// ---- UI ----
function showLogin() {
  $("login").hidden = false;
  $("app").hidden = true;
}

async function showApp() {
  $("login").hidden = true;
  $("app").hidden = false;
  $("who").textContent =
    `Signed in as ${store.get("checkin.name") || "creator"}`;
  await loadEvents();
}

async function loadEvents() {
  const select = $("event-lock");
  const res = await api("/api/v1/events/mine?limit=50");
  if (!res.ok) return;
  const { data } = await res.json();
  select.length = 1; // keep "Any of my events"
  for (const e of data.items) {
    const option = document.createElement("option");
    option.value = e.id;
    option.textContent = `${e.title} · ${new Date(e.startsAt).toLocaleString()}`;
    select.appendChild(option);
  }
  select.value = store.get("checkin.event") || "";
}

/** Shows a big coloured result. textContent only, never innerHTML, so data can't inject HTML. */
function showResult(tone, headline, name, meta) {
  const box = $("result");
  box.className = `card ${tone}`;
  box.replaceChildren();
  for (const [cls, text] of [
    ["big", headline],
    ["name", name],
    ["meta", meta],
  ]) {
    if (!text) continue;
    const div = document.createElement("div");
    div.className = cls;
    div.textContent = text;
    box.appendChild(div);
  }
  box.hidden = false;
  box.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function checkIn(code) {
  showResult("warn", "Checking…", "", "");
  try {
    const eventId = $("event-lock").value || undefined;
    const res = await api("/api/v1/tickets/check-in", {
      method: "POST",
      body: JSON.stringify({ code, eventId }),
    });
    const body = await res.json();
    const t = body.data?.ticket || body.error?.details;
    const when = (iso) => (iso ? new Date(iso).toLocaleTimeString() : "");

    if (res.ok) showResult("ok", "✓ Admit", t.attendeeName, t.eventTitle);
    else if (body.error?.code === "ALREADY_CHECKED_IN")
      showResult(
        "bad",
        "✗ Already used",
        t.attendeeName,
        `Checked in at ${when(t.scannedAt)}`,
      );
    else if (body.error?.code === "WRONG_EVENT")
      showResult(
        "bad",
        "✗ Wrong event",
        t.attendeeName,
        `Ticket is for: ${t.eventTitle}`,
      );
    else
      showResult(
        "bad",
        "✗ Not valid",
        "",
        body.error?.message || "Check-in failed",
      );
  } catch (err) {
    showResult("bad", "✗ Error", "", err.message);
  }
}

// ---- Wiring ----
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("login-error").hidden = true;
  try {
    await login($("email").value, $("password").value);
    await start();
  } catch (err) {
    $("login-error").textContent = err.message;
    $("login-error").hidden = false;
  }
});

$("logout").addEventListener("click", () => {
  clearSession();
  showLogin();
});

$("event-lock").addEventListener("change", (e) =>
  store.set("checkin.event", e.target.value || null),
);

$("manual-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = $("manual-code").value.trim();
  if (code) checkIn(code);
  $("manual-code").value = "";
});

async function start() {
  if (!store.get("checkin.access")) return showLogin();
  await showApp();
  // Arrived from a QR scan? Check that ticket in, then tidy the URL so a page refresh
  // doesn't submit the same code again.
  const code = new URLSearchParams(location.search).get("code");
  if (code) {
    history.replaceState(null, "", "/checkin");
    await checkIn(code);
  }
}

start();
