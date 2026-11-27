"use strict";
// Reads print / filament profiles exported by other slicers and turns them into this app's
// slice settings:
//   - Cura: .curaprofile archives and .inst.cfg files. Their values are CuraEngine settings, so
//     besides the form fields they are passed to the engine as extra settings.
//   - PrusaSlicer / SuperSlicer: exported .ini configs and config bundles (first preset of each kind).
//   - OrcaSlicer / Bambu Studio: preset .json files (process, filament or machine).
// Result: { name, fields: {layerHeight, infill, walls, nozzleTemp, bedTemp, support, brim},
//           cura: {engine key: value}, used: [...], skipped: [...] }
(function (root) {
  const td = new TextDecoder();

  // Engine settings this app always controls itself (machine, placement, templates, temperatures
  // it sets from the form), so an imported profile cannot move the model off the bed or replace
  // the printer's start G-code.
  const PROTECTED = /^(machine_|mesh_|center_object|material_(bed|print)_temp_(prepend|wait)|.*_gcode$|material_print_temperature|material_bed_temperature|layer_height$|infill_sparse_density$|wall_line_count$|support_enable$|support_type$|adhesion_type$|material_diameter$|relative_extrusion$)/;

  const num = (v) => { const n = parseFloat(String(v).replace("%", "")); return Number.isFinite(n) ? n : null; };
  const first = (v) => (Array.isArray(v) ? v[0] : typeof v === "string" && v.includes(",") && !v.includes(" ") ? v.split(",")[0] : v);

  function parseIni(text) {
    const sections = [{ name: "", values: {} }];
    for (let line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t[0] === "#" || t[0] === ";") continue;
      if (t[0] === "[" && t.endsWith("]")) { sections.push({ name: t.slice(1, -1), values: {} }); continue; }
      const eq = t.indexOf("=");
      if (eq > 0) sections[sections.length - 1].values[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
    }
    return sections;
  }

  function result(name) { return { name, fields: {}, cura: {}, used: [], skipped: [] }; }

  // ---- Cura ---------------------------------------------------------------------------------
  function fromCura(files, fallback) {
    const r = result(fallback);
    const values = {};
    for (const text of files) {
      for (const s of parseIni(text)) {
        if (s.name === "general" && s.values.name && r.name === fallback) r.name = s.values.name;
        if (s.name === "values") Object.assign(values, s.values);
      }
    }
    for (let [k, v] of Object.entries(values)) {
      if (v === "" || v[0] === "=") { r.skipped.push(k); continue; } // formulas need Cura's evaluator
      if (v === "True") v = true; else if (v === "False") v = false;
      switch (k) {
        case "layer_height": r.fields.layerHeight = num(v); break;
        case "infill_sparse_density": r.fields.infill = num(v); break;
        case "wall_line_count": r.fields.walls = num(v); break;
        case "material_print_temperature": r.fields.nozzleTemp = num(v); break;
        case "material_bed_temperature": r.fields.bedTemp = num(v); break;
        case "support_enable": r.fields.support = v ? "buildplate" : "off"; break;
        case "support_type": if (values.support_enable === "True") r.fields.support = v === "everywhere" ? "everywhere" : "buildplate"; break;
        case "adhesion_type": r.fields.brim = v === "brim"; break;
        default:
          if (PROTECTED.test(k)) { r.skipped.push(k); continue; }
          r.cura[k] = v;
      }
      r.used.push(k);
    }
    return r;
  }

  // ---- PrusaSlicer / Orca / Bambu -----------------------------------------------------------
  // Same meaning in PrusaSlicer (.ini) and Orca / Bambu (.json), under different names.
  const FIELD_KEYS = {
    layerHeight: ["layer_height"],
    infill: ["fill_density", "sparse_infill_density"],
    walls: ["perimeters", "wall_loops"],
    nozzleTemp: ["temperature", "nozzle_temperature"],
    bedTemp: ["bed_temperature", "textured_plate_temp", "hot_plate_temp"],
  };
  // PrusaSlicer / Orca key -> CuraEngine key, for settings the form does not cover.
  const ENGINE_KEYS = {
    top_solid_layers: "top_layers", top_shell_layers: "top_layers",
    bottom_solid_layers: "bottom_layers", bottom_shell_layers: "bottom_layers",
    perimeter_speed: "speed_wall_x", inner_wall_speed: "speed_wall_x",
    external_perimeter_speed: "speed_wall_0", outer_wall_speed: "speed_wall_0",
    infill_speed: "speed_infill", sparse_infill_speed: "speed_infill",
    top_solid_infill_speed: "speed_topbottom", top_surface_speed: "speed_topbottom",
    travel_speed: "speed_travel",
    first_layer_speed: "speed_layer_0", initial_layer_speed: "speed_layer_0",
    retract_length: "retraction_amount", retraction_length: "retraction_amount", filament_retraction_length: "retraction_amount",
    retract_speed: "retraction_speed", retraction_speed: "retraction_speed",
    retract_lift: "retraction_hop", z_hop: "retraction_hop",
    min_fan_speed: "cool_fan_speed_min", fan_min_speed: "cool_fan_speed_min",
    max_fan_speed: "cool_fan_speed_max", fan_max_speed: "cool_fan_speed_max",
    slowdown_below_layer_time: "cool_min_layer_time", slow_down_layer_time: "cool_min_layer_time",
    brim_width: "brim_width",
    support_material_threshold: "support_angle", support_threshold_angle: "support_angle",
    seam_position: "z_seam_type",
  };
  const BOOKKEEPING = /^(name|inherits|from|version|type|instantiation|setting_id|filament_id|.*_settings_id|compatible_.*|renamed_from|alias)$/;
  const SEAM = { aligned: "back", rear: "back", back: "back", nearest: "shortest", random: "random" };

  function applyPrusaLike(r, kv) {
    for (const [field, keys] of Object.entries(FIELD_KEYS)) {
      for (const k of keys) {
        if (!(k in kv)) continue;
        const v = num(first(kv[k]));
        if (v !== null && !(field in r.fields)) { r.fields[field] = v; r.used.push(k); }
      }
    }
    const on = (k) => k in kv && String(first(kv[k])) === "1";
    if ("support_material" in kv || "enable_support" in kv) {
      const enabled = on("support_material") || on("enable_support");
      const bedOnly = on("support_material_buildplate_only") || on("support_on_build_plate_only");
      r.fields.support = enabled ? (bedOnly ? "buildplate" : "everywhere") : "off";
      r.used.push("support_material", "enable_support", "support_material_buildplate_only", "support_on_build_plate_only");
    }
    const brim = kv.brim_type || kv.brim_width;
    if (brim !== undefined) { r.fields.brim = kv.brim_type ? !/no_brim/.test(kv.brim_type) : num(kv.brim_width) > 0; r.used.push("brim_type"); }
    for (const [k, v0] of Object.entries(kv)) {
      const target = ENGINE_KEYS[k];
      if (!target) { if (!r.used.includes(k) && !BOOKKEEPING.test(k)) r.skipped.push(k); continue; }
      let v = first(v0);
      if (k === "seam_position") v = SEAM[v];
      else if (String(v).endsWith("%")) { r.skipped.push(k); continue; } // relative speeds need the base value
      else v = num(v);
      if (v === null || v === undefined) { r.skipped.push(k); continue; }
      r.cura[target] = v;
      r.used.push(k);
    }
    // CuraEngine wants the hop switched on explicitly.
    if (r.cura.retraction_hop !== undefined) r.cura.retraction_hop_enabled = r.cura.retraction_hop > 0;
  }

  function fromPrusaIni(text, fallback) {
    const sections = parseIni(text);
    const r = result(fallback);
    if (Object.keys(sections[0].values).length) {
      applyPrusaLike(r, sections[0].values);
      return r;
    }
    // A config bundle: merge the first print and the first filament preset that are not abstract.
    const pick = (kind) => sections.find((s) => s.name.startsWith(kind + ":") && !/:\s*\*/.test(s.name));
    const merged = {};
    const names = [];
    for (const kind of ["print", "filament"]) {
      const s = pick(kind);
      if (!s) continue;
      names.push(s.name.slice(kind.length + 1).trim());
      let kv = { ...s.values };
      // One level of "inherits" inside the bundle covers the usual "*common*" pattern.
      if (kv.inherits) {
        const parent = sections.find((p) => p.name === kind + ":" + kv.inherits.replace(/"/g, "").split(";")[0].trim());
        if (parent) kv = { ...parent.values, ...kv };
      }
      Object.assign(merged, kv);
    }
    if (names.length) r.name = names.join(" + ");
    applyPrusaLike(r, merged);
    return r;
  }

  function fromOrcaJson(obj, fallback) {
    const r = result(obj.name || fallback);
    applyPrusaLike(r, obj);
    // Orca keeps a dedicated first-layer bed temperature; the plain one is what matters here.
    return r;
  }

  // ---- entry point --------------------------------------------------------------------------
  async function read(bytes, fileName) {
    const base = (fileName || "profile").replace(/^.*[\\/]/, "");
    const fallback = base.replace(/(\.inst)?\.[^.]*$/, "") || "Imported";
    let r;
    if (root.ModelImport && root.ModelImport.isZip(bytes)) {
      const files = [];
      for (const e of root.ModelImport.readZip(bytes)) files.push(td.decode(await e.read()));
      r = fromCura(files, fallback);
    } else {
      const text = td.decode(bytes);
      const trimmed = text.trim();
      if (trimmed[0] === "{") {
        let obj;
        try { obj = JSON.parse(trimmed); } catch (e) { throw new Error("The JSON profile is damaged: " + e.message); }
        r = fromOrcaJson(obj, fallback);
      } else if (/^\s*\[general\]/m.test(text) && /^\s*\[values\]/m.test(text)) {
        r = fromCura([text], fallback);
      } else {
        r = fromPrusaIni(text, fallback);
      }
    }
    if (!Object.keys(r.fields).length && !Object.keys(r.cura).length) throw new Error("No print or filament settings found in " + base);
    return r;
  }

  const api = { read, PROTECTED };
  root.ProfileImport = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
