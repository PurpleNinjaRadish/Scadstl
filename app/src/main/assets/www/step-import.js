"use strict";
// Runs step/step-worker.js for one conversion at a time. The worker (and the ~50 MB the
// OpenCascade engine can use) is dropped after each file to keep memory free on phones.
(function (root) {
  let pending = Promise.resolve();
  function convert(bytes, kind) {
    return new Promise((resolve, reject) => {
      const worker = new Worker("step/step-worker.js");
      worker.onmessage = (ev) => {
        worker.terminate();
        if (ev.data.ok) resolve({ tris: new Float32Array(ev.data.tris), parts: ev.data.parts });
        else reject(new Error(ev.data.message));
      };
      worker.onerror = (e) => {
        worker.terminate();
        reject(new Error("The CAD converter failed to load" + (e && e.message ? ": " + e.message : "")));
      };
      const copy = bytes.slice().buffer;
      worker.postMessage({ bytes: copy, kind }, [copy]);
    });
  }
  // Returns {tris: Float32Array (9 floats per triangle, mm), parts}.
  root.StepImport = {
    toTriangles(bytes, kind) {
      const run = pending.then(() => convert(bytes, kind));
      pending = run.catch(() => {});
      return run;
    },
  };
})(typeof self !== "undefined" ? self : globalThis);
