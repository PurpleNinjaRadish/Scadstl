"use strict";
// Turns downloaded or opened model files into the binary STL the viewer and slicer use:
// binary or ASCII STL, 3MF (including Bambu/Orca projects whose parts live in separate
// .model files), STEP and IGES CAD files (meshed by step-import.js), and ZIP archives such as
// Thingiverse's "download all files".
// Also exposes the small ZIP reader that profile import uses for .curaprofile archives.
(function (root) {
  const td = new TextDecoder();

  // ---- ZIP ----------------------------------------------------------------------------------
  async function inflateRaw(bytes) {
    const ds = new DecompressionStream("deflate-raw");
    const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
    return new Uint8Array(await out.arrayBuffer());
  }

  // Returns [{name, read(): Promise<Uint8Array>}] from the central directory.
  function readZip(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("Not a ZIP archive");
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = [];
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("Damaged ZIP archive");
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = td.decode(bytes.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      if (name.endsWith("/")) continue;
      entries.push({
        name,
        async read() {
          const lnlen = dv.getUint16(local + 26, true), lxlen = dv.getUint16(local + 28, true);
          const start = local + 30 + lnlen + lxlen;
          const data = bytes.subarray(start, start + csize);
          if (method === 0) return data;
          if (method === 8) return inflateRaw(data);
          throw new Error("Unsupported compression in " + name);
        },
      });
    }
    return entries;
  }

  const isZip = (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

  // ---- STL ----------------------------------------------------------------------------------
  function isBinaryStl(b) {
    if (b.length < 84) return false;
    const n = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(80, true);
    return 84 + n * 50 === b.length;
  }

  function trianglesToStl(tris) { // tris: Float32Array of 9 floats per triangle
    const n = tris.length / 9;
    const out = new Uint8Array(84 + n * 50);
    const dv = new DataView(out.buffer);
    dv.setUint32(80, n, true);
    for (let i = 0, o = 84; i < n; i++, o += 50) {
      const t = tris.subarray(i * 9, i * 9 + 9);
      const ux = t[3] - t[0], uy = t[4] - t[1], uz = t[5] - t[2];
      const vx = t[6] - t[0], vy = t[7] - t[1], vz = t[8] - t[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      dv.setFloat32(o, nx / len, true); dv.setFloat32(o + 4, ny / len, true); dv.setFloat32(o + 8, nz / len, true);
      for (let k = 0; k < 9; k++) dv.setFloat32(o + 12 + k * 4, t[k], true);
    }
    return out;
  }

  function asciiStl(text) {
    const nums = [];
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
    let m;
    while ((m = re.exec(text))) nums.push(+m[1], +m[2], +m[3]);
    if (nums.length < 9 || nums.length % 9) throw new Error("The STL file has no triangles");
    return trianglesToStl(new Float32Array(nums));
  }

  // ---- 3MF ----------------------------------------------------------------------------------
  // 3MF transforms are 12 numbers: a 3x3 matrix by rows (m00 m01 m02 m10 ...) then translation.
  const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const parseTransform = (s) => (s ? s.trim().split(/\s+/).map(Number) : IDENTITY);
  function mul(a, b) { // apply b, then a
    const r = new Array(12);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
      r[i * 3 + j] = b[i * 3] * a[j] + b[i * 3 + 1] * a[3 + j] + b[i * 3 + 2] * a[6 + j];
    for (let j = 0; j < 3; j++) r[9 + j] = b[9] * a[j] + b[10] * a[3 + j] + b[11] * a[6 + j] + a[9 + j];
    return r;
  }
  const attr = (tag, name) => { const m = new RegExp("\\s" + name + "\\s*=\\s*\"([^\"]*)\"").exec(tag); return m ? m[1] : null; };

  // Parses one .model file into {objects: {id: {verts, tris, components}}, items}.
  function parseModelXml(xml) {
    const objects = {};
    const items = [];
    const objRe = /<(?:\w+:)?object\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?object>/g;
    let m;
    while ((m = objRe.exec(xml))) {
      const id = attr(m[1], "id");
      const body = m[2];
      const verts = [], tris = [], components = [];
      const vRe = /<(?:\w+:)?vertex\b([^>]*)\/?>/g;
      let v;
      while ((v = vRe.exec(body))) verts.push(+attr(v[1], "x"), +attr(v[1], "y"), +attr(v[1], "z"));
      const tRe = /<(?:\w+:)?triangle\b([^>]*)\/?>/g;
      while ((v = tRe.exec(body))) tris.push(+attr(v[1], "v1"), +attr(v[1], "v2"), +attr(v[1], "v3"));
      const cRe = /<(?:\w+:)?component\b([^>]*)\/?>/g;
      while ((v = cRe.exec(body))) {
        components.push({ id: attr(v[1], "objectid"), path: attr(v[1], "p:path") || attr(v[1], "path"), transform: parseTransform(attr(v[1], "transform")) });
      }
      objects[id] = { verts, tris, components };
    }
    const itemRe = /<(?:\w+:)?item\b([^>]*)\/?>/g;
    while ((m = itemRe.exec(xml))) {
      if (attr(m[1], "printable") === "0") continue;
      items.push({ id: attr(m[1], "objectid"), path: attr(m[1], "p:path"), transform: parseTransform(attr(m[1], "transform")) });
    }
    return { objects, items };
  }

  async function threeMfToStl(entries) {
    const models = {};
    for (const e of entries) {
      if (/\.model$/i.test(e.name)) models["/" + e.name.replace(/^\/+/, "")] = parseModelXml(td.decode(await e.read()));
    }
    const rootPath = Object.keys(models).find((p) => /^\/3D\/3dmodel\.model$/i.test(p)) || Object.keys(models)[0];
    if (!rootPath) throw new Error("The 3MF file has no model");
    const out = [];
    const emit = (path, id, tf, depth) => {
      const model = models[path];
      const obj = model && model.objects[id];
      if (!obj || depth > 8) return;
      for (let i = 0; i < obj.tris.length; i++) {
        const k = obj.tris[i] * 3;
        const x = obj.verts[k], y = obj.verts[k + 1], z = obj.verts[k + 2];
        out.push(x * tf[0] + y * tf[3] + z * tf[6] + tf[9],
                 x * tf[1] + y * tf[4] + z * tf[7] + tf[10],
                 x * tf[2] + y * tf[5] + z * tf[8] + tf[11]);
      }
      for (const c of obj.components) emit(c.path ? "/" + c.path.replace(/^\/+/, "") : path, c.id, mul(tf, c.transform), depth + 1);
    };
    for (const it of models[rootPath].items) emit(it.path ? "/" + it.path.replace(/^\/+/, "") : rootPath, it.id, it.transform, 0);
    if (!out.length) throw new Error("The 3MF file has no printable triangles");
    return trianglesToStl(new Float32Array(out));
  }

  // ---- entry point --------------------------------------------------------------------------
  const MODEL_EXT = /\.(stl|3mf|step|stp|iges|igs)$/i;

  // "step", "iges" or null.
  function cadKind(bytes, fileName) {
    if (/\.(step|stp)$/i.test(fileName)) return "step";
    if (/\.(iges|igs)$/i.test(fileName)) return "iges";
    const head = td.decode(bytes.subarray(0, Math.min(bytes.length, 80)));
    if (/^\s*ISO-10303-21\s*;/.test(head)) return "step";
    return null;
  }

  async function cadToStl(bytes, kind) {
    if (!root.StepImport) throw new Error("Opening STEP and IGES files needs the app");
    const r = await root.StepImport.toTriangles(bytes, kind);
    return { stl: trianglesToStl(r.tris), parts: r.parts };
  }

  // Returns {stl, name}. `name` is the model's base name without extension.
  async function toStl(bytes, fileName) {
    const base = (fileName || "model").replace(/^.*[\\/]/, "");
    if (isZip(bytes)) {
      const entries = readZip(bytes);
      if (/\.3mf$/i.test(base) || entries.some((e) => /^3D\/.*\.model$/i.test(e.name))) {
        return { stl: await threeMfToStl(entries), name: base.replace(/(\.gcode)?\.3mf$/i, "") };
      }
      // An archive of models: take the largest STL/3MF in it.
      const inner = entries.filter((e) => MODEL_EXT.test(e.name) && !/__MACOSX/.test(e.name));
      if (!inner.length) throw new Error("No STL, 3MF or STEP file in " + base);
      let best = null, bestBytes = null;
      for (const e of inner) {
        const b = await e.read();
        if (!bestBytes || b.length > bestBytes.length) { best = e; bestBytes = b; }
      }
      const r = await toStl(bestBytes, best.name);
      r.others = inner.length - 1;
      return r;
    }
    const name = base.replace(/\.[^.]*$/, "") || "model";
    const kind = cadKind(bytes, base);
    if (kind) {
      const r = await cadToStl(bytes, kind);
      return { stl: r.stl, name, parts: r.parts, cad: kind };
    }
    if (isBinaryStl(bytes)) return { stl: bytes, name };
    const head = td.decode(bytes.subarray(0, Math.min(bytes.length, 512)));
    if (/^\s*solid\b/.test(head)) return { stl: asciiStl(td.decode(bytes)), name };
    throw new Error("Not an STL, 3MF, STEP, IGES or ZIP file: " + base);
  }

  const api = { toStl, readZip, isZip, trianglesToStl, cadKind };
  root.ModelImport = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
