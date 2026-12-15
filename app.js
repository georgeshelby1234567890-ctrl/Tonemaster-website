(() => {
  "use strict";

  const AUTHORISED_ADMIN_EMAIL = "manqobagininda982@gmail.com";
  const MAX_PACK_BYTES = 500 * 1024 * 1024;
  const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
  const cfg = window.TONEMASTER || {};
  const $ = (id) => document.getElementById(id);

  // In-memory auth session ONLY (never persisted to browser storage).
  let idToken = null;
  let refreshToken = null;
  let tokenExpiresAtMs = 0;
  let signedInEmail = "";
  let idleTimer = null;
  let activeDialogDevice = null;
  let dashboard = {
    stats: {},
    users: [],
    devices: [],
    instrumentPacks: [],
    beatPacks: [],
    appConfig: {},
    licenceHistory: [],
    auditLogs: [],
  };

  function setStatus(message, kind = "") {
    const el = $("status-banner");
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      el.className = "notice";
      return;
    }
    el.hidden = false;
    el.textContent = message;
    el.className = kind ? `notice ${kind}` : "notice";
  }

  function showView(view) {
    $("login-section").hidden = view !== "login";
    $("not-authorised-section").hidden = view !== "unauthorised";
    $("dashboard-main").hidden = view !== "dashboard";
    $("session-controls").hidden = view !== "dashboard";
  }

  function signOut(reason = "") {
    idToken = null;
    refreshToken = null;
    tokenExpiresAtMs = 0;
    signedInEmail = "";
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    $("login-password").value = "";
    $("admin-identity").textContent = "Firebase Auth + Supabase Backend · Single Authorised Owner";
    showView("login");
    if (reason) setStatus(reason, "error");
  }

  function resetIdleTimer() {
    if (!idToken) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      signOut("Signed out automatically after 15 minutes of inactivity.");
    }, IDLE_TIMEOUT_MS);
  }

  ["click", "keydown", "input", "mousemove"].forEach((evt) => {
    window.addEventListener(evt, resetIdleTimer, { passive: true });
  });

  async function ensureFreshToken() {
    if (!idToken) throw new Error("Not signed in.");
    if (Date.now() < tokenExpiresAtMs - 60_000 || !refreshToken) {
      return idToken;
    }
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
    const res = await fetch(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(cfg.firebaseWebApiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.id_token) {
      signOut("Firebase session expired. Please sign in again.");
      throw new Error("Session expired.");
    }
    idToken = json.id_token;
    refreshToken = json.refresh_token || refreshToken;
    tokenExpiresAtMs = Date.now() + Number(json.expires_in || 3600) * 1000;
    return idToken;
  }

  async function callEdgeFunction(fnName, payload) {
    if (!cfg.supabaseUrl || cfg.supabaseUrl.includes("YOUR_PROJECT_REF")) {
      throw new Error("Configure supabaseUrl and supabaseAnonKey in admin-panel/config.js.");
    }
    const token = await ensureFreshToken();
    const res = await fetch(`${cfg.supabaseUrl.replace(/\/$/, "")}/functions/v1/${fnName}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: cfg.supabaseAnonKey || "",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload || {}),
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 403) {
      showNotAuthorised(json.error || "Not Authorised");
      throw new Error("Not Authorised");
    }
    if (!res.ok || json.error) {
      throw new Error(json.error || `HTTP ${res.status}`);
    }
    return json;
  }

  function showNotAuthorised(detail) {
    idToken = null;
    refreshToken = null;
    tokenExpiresAtMs = 0;
    $("not-authorised-detail").textContent = detail || "Not Authorised: administrator email required.";
    showView("unauthorised");
  }

  // DOM helpers: strictly textContent / Node insertion only (no HTML string parsing).
  function clearChildren(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function buildBadge(text, variant) {
    const span = document.createElement("span");
    span.className = `badge ${variant || ""}`.trim();
    span.textContent = text;
    return span;
  }

  function buildButton(label, cls, onClick) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = cls ? `small ${cls}` : "small";
    btn.textContent = label;
    btn.addEventListener("click", onClick);
    return btn;
  }

  function renderTable(tableId, headers, rows) {
    const table = $(tableId);
    clearChildren(table);
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    for (const h of headers) {
      const th = document.createElement("th");
      th.textContent = h;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const r of rows) {
      const tr = document.createElement("tr");
      for (const cellVal of r) {
        const td = document.createElement("td");
        if (cellVal instanceof Node) {
          td.appendChild(cellVal);
        } else {
          td.textContent = cellVal == null ? "" : String(cellVal);
        }
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
  }

  function formatDate(val) {
    if (!val) return "—";
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? String(val) : d.toLocaleString();
  }

  function renderStats() {
    const grid = $("stats-grid");
    clearChildren(grid);
    const s = dashboard.stats || {};
    const items = [
      ["Total Users", s.totalUsers ?? 0],
      ["Devices", s.totalDevices ?? 0],
      ["Pending Devices", s.pendingDevices ?? 0],
      ["Active Licences", s.activeLicences ?? 0],
      ["Expired", s.expiredLicences ?? 0],
      ["Revoked", s.revokedLicences ?? 0],
      ["Published Tones", s.publishedInstrumentPacks ?? 0],
      ["Published Beats", s.publishedBeatPacks ?? 0],
      ["Total Downloads", s.totalDownloads ?? 0],
    ];
    for (const [label, value] of items) {
      const box = document.createElement("div");
      box.className = "stat-card";
      const valNode = document.createElement("div");
      valNode.className = "stat-value";
      valNode.textContent = String(value);
      const lblNode = document.createElement("div");
      lblNode.className = "stat-label";
      lblNode.textContent = label;
      box.append(valNode, lblNode);
      grid.appendChild(box);
    }
  }

  function openLicenceModal(device, defaultAction = "grantLicence") {
    activeDialogDevice = device;
    $("licence-dialog-title").textContent = `Licence · ${device.device_id}`;
    $("licence-dialog-target").textContent = `${device.email || device.firebase_uid} · ${device.model || "Android"}`;
    $("licence-action").value = defaultAction;
    $("licence-duration-mode").value = "lifetime";
    $("licence-duration-value-wrap").hidden = true;
    $("licence-reference").value = device.licence?.reference || "";
    $("licence-note").value = device.licence?.note || "";
    $("licence-dialog").showModal();
  }

  async function revokeDeviceLicence(device) {
    const note = window.prompt(`Revoke licence for ${device.device_id}? Reason note:`, "Revoked by admin");
    if (note === null) return;
    try {
      await callEdgeFunction("admin-api", {
        action: "revokeLicence",
        uid: device.firebase_uid,
        deviceId: device.device_id,
        note,
      });
      setStatus(`Revoked licence for ${device.device_id}.`, "ok");
      await refreshOverview();
    } catch (e) {
      setStatus(e.message, "error");
    }
  }

  function renderDevices() {
    const q = $("device-search").value.trim().toLowerCase();
    const filtered = (dashboard.devices || []).filter((d) => {
      if (!q) return true;
      return `${d.email} ${d.firebase_uid} ${d.device_id} ${d.effective_status} ${d.model}`.toLowerCase().includes(q);
    });
    renderTable(
      "devices-table",
      ["User", "Device ID", "Model", "Status", "Licence Window", "Expiry", "Updated", "Actions"],
      filtered.map((d) => {
        const statusLower = String(d.effective_status || "trial").toLowerCase();
        const badgeCls = statusLower === "active"
          ? "active"
          : statusLower === "pending"
            ? "pending"
            : (statusLower === "revoked" || statusLower === "expired")
              ? statusLower
              : "";
        const wrap = document.createElement("div");
        wrap.className = "row-gap";
        wrap.append(
          buildButton("Approve / Grant", "primary", () => openLicenceModal(d, "grantLicence")),
          buildButton("Extend", "", () => openLicenceModal(d, "extendLicence")),
          buildButton("Revoke", "danger", () => revokeDeviceLicence(d)),
        );
        return [
          d.email || d.firebase_uid,
          d.device_id,
          d.model,
          buildBadge(d.effective_status || "TRIAL", badgeCls),
          d.duration_label || "—",
          d.licence?.expires_at ? formatDate(d.licence.expires_at) : (d.effective_status === "ACTIVE" ? "Lifetime" : "—"),
          formatDate(d.updated_at),
          wrap,
        ];
      }),
    );
  }

  function renderUsers() {
    const q = $("user-search").value.trim().toLowerCase();
    const filtered = (dashboard.users || []).filter((u) =>
      !q || `${u.email} ${u.firebase_uid} ${u.display_name}`.toLowerCase().includes(q),
    );
    renderTable(
      "users-table",
      ["Email", "Name", "Phone", "UID", "Verified", "Last Login"],
      filtered.map((u) => [
        u.email,
        u.display_name || "—",
        u.phone || "—",
        u.firebase_uid,
        u.email_verified ? "Verified" : "Unverified",
        formatDate(u.last_login_at),
      ]),
    );
  }

  async function togglePackPublish(packType, pack) {
    try {
      await callEdgeFunction("admin-api", {
        action: "togglePackPublish",
        packType,
        packId: pack.pack_id,
        isPublished: !pack.is_published,
      });
      setStatus(`${pack.title} ${!pack.is_published ? "published" : "unpublished"}.`, "ok");
      await refreshOverview();
    } catch (e) {
      setStatus(e.message, "error");
    }
  }

  async function deletePack(packType, pack) {
    if (!window.confirm(`Delete pack '${pack.title}' and its private ZIP file?`)) return;
    try {
      await callEdgeFunction("admin-api", {
        action: "deletePack",
        packType,
        packId: pack.pack_id,
      });
      setStatus(`Deleted pack ${pack.title}.`, "ok");
      await refreshOverview();
    } catch (e) {
      setStatus(e.message, "error");
    }
  }

  function renderPacks() {
    const mapRows = (packType, rows) =>
      (rows || []).map((p) => {
        const actions = document.createElement("div");
        actions.className = "row-gap";
        actions.append(
          buildButton(p.is_published ? "Unpublish" : "Publish", p.is_published ? "" : "primary", () => togglePackPublish(packType, p)),
          buildButton("Delete", "danger", () => deletePack(packType, p)),
        );
        const sizeMb = `${(Number(p.file_size_bytes || 0) / (1024 * 1024)).toFixed(2)} MB`;
        const extra = packType === "beat" ? `${p.bpm} BPM` : p.pricing_type;
        return [
          p.title,
          p.pack_id,
          `${p.category} · ${extra}`,
          sizeMb,
          p.sha256 ? `${p.sha256.slice(0, 12)}…` : "—",
          String(p.download_count ?? 0),
          buildBadge(p.is_published ? "Published" : "Draft", p.is_published ? "active" : "pending"),
          actions,
        ];
      });

    renderTable(
      "instrument-packs-table",
      ["Title", "Pack ID", "Category", "Size", "SHA-256", "Downloads", "Status", "Actions"],
      mapRows("instrument", dashboard.instrumentPacks),
    );
    renderTable(
      "beat-packs-table",
      ["Title", "Pack ID", "Category / BPM", "Size", "SHA-256", "Downloads", "Status", "Actions"],
      mapRows("beat", dashboard.beatPacks),
    );
  }

  function renderMaintenanceAndConfig() {
    const c = dashboard.appConfig || {};
    $("maint-enabled").checked = Boolean(c.maintenance_enabled);
    $("maint-message").value = c.maintenance_message || "";
    $("cfg-latest-version").value = c.latest_version || "1.0";
    $("cfg-min-version").value = c.min_supported_version || "1.0";
    $("cfg-store-enabled").checked = c.store_enabled !== false;
    $("cfg-announcement").value = c.announcement || "";
  }

  function renderLogs() {
    renderTable(
      "history-table",
      ["Date", "Action", "UID", "Device ID", "Before", "After", "Expiry", "Ref"],
      (dashboard.licenceHistory || []).map((h) => [
        formatDate(h.created_at),
        h.action,
        h.firebase_uid,
        h.device_id,
        h.before_state?.status || "—",
        h.after_state?.status || "—",
        h.expires_at ? formatDate(h.expires_at) : "Lifetime",
        h.reference || "—",
      ]),
    );
    renderTable(
      "audit-table",
      ["Date", "Admin", "Action", "Target", "Details"],
      (dashboard.auditLogs || []).map((a) => [
        formatDate(a.created_at),
        a.actor_email,
        a.action,
        a.target,
        JSON.stringify(a.details || {}),
      ]),
    );
  }

  function renderAll() {
    renderStats();
    renderDevices();
    renderUsers();
    renderPacks();
    renderMaintenanceAndConfig();
    renderLogs();
  }

  async function refreshOverview() {
    const res = await callEdgeFunction("admin-api", { action: "overview" });
    dashboard = res;
    renderAll();
  }

  async function computeFileSha256Hex(file) {
    const buffer = await file.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  async function uploadPackResumableOrSigned(bucket, storagePath, file, onProgress) {
    const base = cfg.supabaseUrl.replace(/\/$/, "");
    const token = await ensureFreshToken();
    const tusEndpoint = `${base}/storage/v1/upload/resumable`;
    const metaHeader = [
      `bucketName ${btoa(bucket)}`,
      `objectName ${btoa(storagePath)}`,
      `contentType ${btoa("application/zip")}`,
    ].join(",");

    // Try Supabase TUS resumable upload first (supports pausing/resuming up to 500 MB)
    const createRes = await fetch(tusEndpoint, {
      method: "POST",
      headers: {
        apikey: cfg.supabaseAnonKey || "",
        Authorization: `Bearer ${token}`,
        "Tus-Resumable": "1.0.0",
        "Upload-Length": String(file.size),
        "Upload-Metadata": metaHeader,
        "x-upsert": "true",
      },
    });

    if (createRes.ok && createRes.headers.get("location")) {
      const uploadUrl = new URL(createRes.headers.get("location"), base).toString();
      const chunkSize = 5 * 1024 * 1024;
      let offset = 0;
      while (offset < file.size) {
        const end = Math.min(offset + chunkSize, file.size);
        const chunk = file.slice(offset, end);
        const patchRes = await fetch(uploadUrl, {
          method: "PATCH",
          headers: {
            apikey: cfg.supabaseAnonKey || "",
            Authorization: `Bearer ${await ensureFreshToken()}`,
            "Tus-Resumable": "1.0.0",
            "Upload-Offset": String(offset),
            "Content-Type": "application/offset+octet-stream",
          },
          body: chunk,
        });
        if (!patchRes.ok) {
          throw new Error(`TUS chunk upload failed at offset ${offset} (HTTP ${patchRes.status}).`);
        }
        offset = end;
        onProgress(Math.round((offset * 100) / file.size));
      }
      return storagePath;
    }

    // Fallback to admin-minted signed upload URL (works even before Third-Party Auth toggle)
    const prep = await callEdgeFunction("admin-api", {
      action: "createPackUploadUrl",
      packType: bucket === "instrument-packs" ? "instrument" : "beat",
      packId: storagePath.split("/")[0] || "pack",
      fileName: file.name,
    });
    const putRes = await fetch(prep.signedUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/zip" },
      body: file,
    });
    if (!putRes.ok) {
      throw new Error(`Signed storage upload failed (HTTP ${putRes.status}).`);
    }
    onProgress(100);
    return prep.storagePath;
  }

  // Event listeners (all attached cleanly via JS — zero inline HTML handlers)
  $("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    setStatus("");
    try {
      if (!cfg.firebaseWebApiKey || cfg.firebaseWebApiKey.includes("PASTE_")) {
        throw new Error("Configure firebaseWebApiKey in admin-panel/config.js first.");
      }
      const email = $("login-email").value.trim();
      const password = $("login-password").value;
      if (email.toLowerCase() !== AUTHORISED_ADMIN_EMAIL) {
        showNotAuthorised(`Account '${email}' is not authorised for ToneMaster Administration.`);
        return;
      }

      const authRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(cfg.firebaseWebApiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password, returnSecureToken: true }),
        },
      );
      const authJson = await authRes.json().catch(() => ({}));
      if (!authRes.ok || authJson.error || !authJson.idToken) {
        throw new Error(authJson.error?.message || `Sign-in failed (HTTP ${authRes.status})`);
      }

      idToken = authJson.idToken;
      refreshToken = authJson.refreshToken || null;
      tokenExpiresAtMs = Date.now() + Number(authJson.expiresIn || 3600) * 1000;
      signedInEmail = authJson.email || email;

      await refreshOverview();
      $("admin-identity").textContent = `Signed in as ${signedInEmail} · Idle timeout: 15 min`;
      $("login-password").value = "";
      showView("dashboard");
      resetIdleTimer();
    } catch (e) {
      if (e.message !== "Not Authorised") {
        setStatus(e.message, "error");
      }
    }
  });

  $("sign-out-btn").addEventListener("click", () => signOut("Signed out cleanly."));
  $("not-auth-back-btn").addEventListener("click", () => signOut(""));
  $("refresh-all-btn").addEventListener("click", () => {
    refreshOverview().then(() => setStatus("Dashboard refreshed.", "ok")).catch((e) => setStatus(e.message, "error"));
  });

  $("device-search").addEventListener("input", renderDevices);
  $("user-search").addEventListener("input", renderUsers);

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const target = btn.getAttribute("data-tab");
      ["overview", "users", "packs", "maintenance", "logs"].forEach((name) => {
        $(`tab-${name}`).hidden = name !== target;
      });
    });
  });

  $("licence-duration-mode").addEventListener("change", () => {
    $("licence-duration-value-wrap").hidden = $("licence-duration-mode").value === "lifetime";
  });
  $("licence-cancel-btn").addEventListener("click", () => $("licence-dialog").close());
  $("licence-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!activeDialogDevice) return;
    try {
      await callEdgeFunction("admin-api", {
        action: $("licence-action").value,
        uid: activeDialogDevice.firebase_uid,
        deviceId: activeDialogDevice.device_id,
        durationMode: $("licence-duration-mode").value,
        durationValue: Number($("licence-duration-value").value || 0),
        reference: $("licence-reference").value.trim(),
        note: $("licence-note").value.trim(),
      });
      $("licence-dialog").close();
      setStatus(`Licence updated for ${activeDialogDevice.device_id}.`, "ok");
      await refreshOverview();
    } catch (e) {
      setStatus(e.message, "error");
    }
  });

  $("pack-type").addEventListener("change", () => {
    $("pack-bpm-wrap").hidden = $("pack-type").value !== "beat";
  });

  $("pack-file").addEventListener("change", () => {
    const file = $("pack-file").files[0];
    if (!file) {
      $("pack-file-meta").textContent = "No file selected.";
      return;
    }
    const mb = (file.size / (1024 * 1024)).toFixed(2);
    $("pack-file-meta").textContent = `${file.name} · ${mb} MB${file.size > MAX_PACK_BYTES ? " (EXCEEDS 500 MB LIMIT)" : ""}`;
  });

  $("pack-upload-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const file = $("pack-file").files[0];
    if (!file) {
      setStatus("Select a pack ZIP file first.", "error");
      return;
    }
    if (file.size > MAX_PACK_BYTES) {
      setStatus("File exceeds the 500 MB pack limit.", "error");
      return;
    }
    const packType = $("pack-type").value;
    const packId = $("pack-id").value.trim();
    const bucket = packType === "instrument" ? "instrument-packs" : "beat-packs";
    const initialPath = `${packId}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;

    $("pack-upload-submit").disabled = true;
    $("pack-upload-progress").hidden = false;
    $("pack-upload-progress").value = 0;

    try {
      setStatus("Computing SHA-256 checksum...");
      const sha256 = await computeFileSha256Hex(file);
      setStatus(`Uploading ${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB)...`);
      const finalPath = await uploadPackResumableOrSigned(bucket, initialPath, file, (pct) => {
        $("pack-upload-progress").value = pct;
      });
      await callEdgeFunction("admin-api", {
        action: "upsertPack",
        packType,
        packId,
        title: $("pack-title").value.trim(),
        category: $("pack-category").value.trim(),
        description: $("pack-description").value.trim(),
        bpm: Number($("pack-bpm").value || 120),
        pricingType: $("pack-pricing").value,
        priceZar: Number($("pack-price").value || 0),
        version: $("pack-version").value.trim(),
        storagePath: finalPath,
        fileSizeBytes: file.size,
        sha256,
        isPublished: $("pack-publish-now").checked,
      });
      setStatus(`Uploaded & saved pack '${$("pack-title").value.trim()}'.`, "ok");
      $("pack-upload-form").reset();
      $("pack-file-meta").textContent = "No file selected.";
      await refreshOverview();
    } catch (e) {
      setStatus(e.message, "error");
    } finally {
      $("pack-upload-submit").disabled = false;
      $("pack-upload-progress").hidden = true;
    }
  });

  $("maintenance-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await callEdgeFunction("adminSetMaintenance", {
        enabled: $("maint-enabled").checked,
        message: $("maint-message").value.trim(),
      });
      setStatus("Maintenance state updated.", "ok");
      await refreshOverview();
    } catch (e) {
      setStatus(e.message, "error");
    }
  });

  $("config-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await callEdgeFunction("admin-api", {
        action: "updateAppConfig",
        latestVersion: $("cfg-latest-version").value.trim(),
        minSupportedVersion: $("cfg-min-version").value.trim(),
        storeEnabled: $("cfg-store-enabled").checked,
        announcement: $("cfg-announcement").value.trim(),
      });
      setStatus("App configuration saved.", "ok");
      await refreshOverview();
    } catch (e) {
      setStatus(e.message, "error");
    }
  });

  showView("login");
})();
