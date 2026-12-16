"use strict";
(function () {
  const $ = (id) => document.getElementById(id);
  const bridge = window.Android || null; // provided by MainActivity; absent in a plain browser

  const EXAMPLES = {
    "Text plate":
`// Nameplate with raised text
label = "OpenSCAD";
size  = 10;   // text height, mm
pad   = 4;
w = len(label) * size * 0.95 + pad * 2;

cube([w, size + pad * 2, 2]);
translate([pad, pad, 2])
  linear_extrude(1.5)
    text(label, size = size, font = "Liberation Sans:style=Bold");
`,
    "Box with hole":
`// Cube with a spherical cut-out
$fn = 48;
difference() {
  cube(20, center = true);
  sphere(13);
}
`,
    "Hex nut":
`// Simple M8-style hex nut (no thread)
$fn = 60;
difference() {
  cylinder(h = 6.5, d = 15, $fn = 6);
  translate([0, 0, -1]) cylinder(h = 9, d = 8);
}
`,
  };

  const code = $("code"), statusEl = $("status"), logEl = $("log");
  const btnRender = $("render"), btnCancel = $("cancel"), btnSave = $("save"), btnPrint = $("print");
  let worker = null, rendering = false, lastStl = null, baseName = "model", lastError = "";

  // ---- UI helpers -------------------------------------------------------
  function setStatus(text, isError) {
    statusEl.textContent = text;
    statusEl.classList.toggle("err", !!isError);
  }
  function addLog(text) {
    const span = document.createElement("span");
    if (/error/i.test(text)) { span.className = "e"; if (!lastError) lastError = text; }
    else if (/warning|deprecated/i.test(text)) span.className = "w";
    span.textContent = text + "\n";
    logEl.appendChild(span);
    logEl.scrollTop = logEl.scrollHeight;
  }
  function showTab(name) {
    const isLog = name === "log";
    $("tabLog").classList.toggle("on", isLog);
    $("tabPreview").classList.toggle("on", !isLog);
    logEl.classList.toggle("hidden", !isLog);
    $("view").classList.toggle("hidden", isLog);
    $("hint").classList.toggle("hidden", isLog || !!lastStl);
    if (!isLog && viewer.ok) viewer.redraw();
  }
  function setBusy(busy) {
    rendering = busy;
    btnRender.disabled = busy;
    btnCancel.classList.toggle("hidden", !busy);
    btnSave.disabled = busy || !lastStl;
    btnPrint.disabled = busy || !lastStl;
  }

  const viewer = new StlViewer($("view"));
  if (!viewer.ok) $("hint").textContent = "3D preview is not available on this device. Rendering and saving still work.";

  // ---- Worker -----------------------------------------------------------
  function startWorker() {
    worker = new Worker("worker.js", { type: "module" });
    worker.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === "ready") {
        if (!rendering) setStatus("Ready");
      } else if (m.type === "log") {
        addLog(m.text);
      } else if (m.type === "done") {
        const dims = showModel(new Uint8Array(m.stl));
        setBusy(false);
        setStatus(dims + " · " + (m.ms / 1000).toFixed(1) + " s");
        showTab("preview");
      } else if (m.type === "error") {
        setBusy(false);
        setStatus(lastError || m.message, true);
        addLog("ERROR: " + m.message);
        showTab("log");
      }
    };
    worker.onerror = (e) => {
      setBusy(false);
      setStatus("Engine failed to load", true);
      addLog("ERROR: " + (e.message || "worker error"));
      showTab("log");
    };
  }

  // Shows a binary STL in the preview and makes it the model to save and print.
  // Returns "N triangles · W×D×H mm" for the status line.
  function showModel(stl) {
    lastStl = stl;
    if (window.PrintUI) window.PrintUI.modelChanged();
    const tris = new DataView(stl.buffer, stl.byteOffset, stl.byteLength).getUint32(80, true);
    let dims = "";
    if (viewer.ok) {
      const info = viewer.setMesh(lastStl);
      dims = " · " + info.size.map((v) => +v.toFixed(1)).join("×") + " mm";
    }
    btnSave.disabled = rendering || !lastStl;
    btnPrint.disabled = rendering || !lastStl;
    return tris.toLocaleString() + " triangles" + dims;
  }

  // Opens a downloaded or picked STL / 3MF / STEP / IGES / ZIP as the current model.
  async function openModelBytes(bytes, fileName) {
    setStatus(ModelImport.cadKind(bytes, fileName || "")
      ? "Converting " + fileName + " to a mesh…" : "Opening " + fileName + "…");
    try {
      const r = await ModelImport.toStl(bytes, fileName);
      baseName = r.name || "model";
      persist();
      const info = showModel(r.stl);
      setStatus(r.name + ": " + info + (r.parts > 1 ? " · " + r.parts + " parts" : "") +
        (r.others ? " · " + r.others + " more file(s) in the archive" : ""));
      showTab("preview");
    } catch (e) {
      setStatus((e && e.message) || String(e), true);
    }
  }
  // MainActivity keeps the last opened or downloaded file and serves it at /__opened.
  async function fetchOpened() {
    const res = await fetch("/__opened?t=" + Date.now());
    if (!res.ok) throw new Error("The file could not be read");
    return new Uint8Array(await res.arrayBuffer());
  }

  function render() {
    if (rendering) return;
    if (!code.value.trim()) { setStatus("Nothing to render", true); return; }
    logEl.textContent = "";
    lastError = "";
    persist();
    setBusy(true);
    setStatus("Rendering…");
    worker.postMessage({ type: "render", code: code.value });
  }
  function cancel() {
    if (!rendering) return;
    worker.terminate();
    startWorker();
    setBusy(false);
    setStatus("Cancelled");
  }

  // ---- Save / open ------------------------------------------------------
  // Hands bytes to MainActivity in base64 chunks (it buffers them in a temp file).
  function pushBytes(bytes) {
    const CHUNK = 3 * 131072;
    bridge.dataBegin();
    for (let off = 0; off < bytes.length; off += CHUNK) {
      const part = bytes.subarray(off, Math.min(off + CHUNK, bytes.length));
      let bin = "";
      for (let i = 0; i < part.length; i += 0x8000) {
        bin += String.fromCharCode.apply(null, part.subarray(i, i + 0x8000));
      }
      bridge.dataAppend(btoa(bin));
    }
  }
  // Saves through Android's "save as" picker, or as a download in a plain browser.
  function saveBytes(bytes, name, mime) {
    if (bridge) {
      pushBytes(bytes);
      bridge.dataSave(name, mime);
    } else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([bytes], { type: mime }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
  }
  function save() {
    if (lastStl) saveBytes(lastStl, baseName + ".stl", "model/stl");
  }
  function setCode(text, name) {
    code.value = text;
    if (name) baseName = name.replace(/\.[^.]*$/, "") || "model";
    persist();
  }
  function persist() {
    try { localStorage.setItem("scad.code", code.value); localStorage.setItem("scad.name", baseName); } catch (e) {}
  }

  // Callbacks invoked from MainActivity.
  window.App = {
    bridge, pushBytes, saveBytes,
    stl: () => lastStl,
    name: () => baseName,
    snapshot: () => (viewer.ok ? viewer.snapshot() : null),
  };
  window.onNative = {
    saved(ok, msg) {
      setStatus(ok ? "Saved " + msg : "Save failed: " + msg, !ok);
      if (window.PrintUI) window.PrintUI.saved(ok, msg);
    },
    printer(...args) { if (window.PrintUI) window.PrintUI.native(...args); },
    pc(...args) { if (window.PrintUI) window.PrintUI.pcNative(...args); },
    opened(name, text) { setCode(text, name); setStatus("Opened " + name); },
    // A model or profile file is waiting at /__opened (picked, shared to the app, or downloaded
    // in the model browser).
    async fileReady(purpose, name) {
      try {
        const bytes = await fetchOpened();
        if (purpose === "profile") { if (window.PrintUI) window.PrintUI.importProfile(bytes, name); }
        else await openModelBytes(bytes, name);
      } catch (e) {
        setStatus((e && e.message) || String(e), true);
      }
    },
    failed(msg) { setStatus(msg, true); },
  };

  // ---- Wire up ----------------------------------------------------------
  btnRender.onclick = render;
  btnCancel.onclick = cancel;
  btnSave.onclick = save;
  btnPrint.onclick = () => window.PrintUI && window.PrintUI.open();
  $("tabPreview").onclick = () => showTab("preview");
  $("tabLog").onclick = () => showTab("log");
  $("open").onclick = () => (bridge ? bridge.openFile("model") : $("file").click());
  $("models").onclick = () => (bridge ? bridge.openBrowser() : window.open("https://www.printables.com/model", "_blank"));
  $("file").onchange = (e) => {
    const f = e.target.files[0];
    if (f && /\.scad$/i.test(f.name)) f.text().then((t) => { setCode(t, f.name); setStatus("Opened " + f.name); });
    else if (f) f.arrayBuffer().then((b) => openModelBytes(new Uint8Array(b), f.name));
    e.target.value = "";
  };
  const sel = $("examples");
  Object.keys(EXAMPLES).forEach((k) => sel.add(new Option(k, k)));
  sel.onchange = () => {
    if (sel.value) { setCode(EXAMPLES[sel.value], sel.value.toLowerCase().replace(/\s+/g, "-")); setStatus("Loaded example"); }
    sel.value = "";
  };
  let saveTimer = 0;
  code.addEventListener("input", () => { clearTimeout(saveTimer); saveTimer = setTimeout(persist, 400); });

  let stored = null;
  try { stored = localStorage.getItem("scad.code"); baseName = localStorage.getItem("scad.name") || baseName; } catch (e) {}
  if (stored) code.value = stored; else setCode(EXAMPLES["Text plate"], "text-plate");

  startWorker();
})();
