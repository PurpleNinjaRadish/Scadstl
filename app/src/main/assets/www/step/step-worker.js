// Converts STEP / IGES (exact CAD surfaces) into triangles, off the UI thread.
// Uses occt-import-js: OpenCascade compiled to WebAssembly (LGPL-2.1, see LICENSE-*.txt).
"use strict";
importScripts("occt-import-js.js");

// Chord error 0.02 mm and 0.2 rad between facets: smooth enough for printing curved parts
// without producing huge meshes.
const PARAMS = {
  linearUnit: "millimeter",
  linearDeflectionType: "absolute_value",
  linearDeflection: 0.02,
  angularDeflection: 0.2,
};

let occtPromise = null;
const occt = () => (occtPromise ||= occtimportjs({ locateFile: (f) => f }));

onmessage = async (ev) => {
  const { bytes, kind } = ev.data;
  try {
    const lib = await occt();
    const data = new Uint8Array(bytes);
    const result = kind === "iges" ? lib.ReadIgesFile(data, PARAMS) : lib.ReadStepFile(data, PARAMS);
    if (!result || !result.success) {
      throw new Error("Could not read this " + (kind === "iges" ? "IGES" : "STEP") + " file (it may be damaged or use an unsupported variant)");
    }
    let count = 0;
    for (const m of result.meshes) count += m.index.array.length;
    if (!count) throw new Error("The file has no solid or surface geometry");
    // Meshes come out in assembly (world) coordinates; flatten them into one triangle soup.
    const tris = new Float32Array(count * 3);
    let o = 0;
    for (const m of result.meshes) {
      const pos = m.attributes.position.array, idx = m.index.array;
      for (let i = 0; i < idx.length; i++) {
        const k = idx[i] * 3;
        tris[o++] = pos[k]; tris[o++] = pos[k + 1]; tris[o++] = pos[k + 2];
      }
    }
    postMessage({ ok: true, tris: tris.buffer, parts: result.meshes.length }, [tris.buffer]);
  } catch (e) {
    postMessage({ ok: false, message: (e && e.message) || String(e) });
  }
};
