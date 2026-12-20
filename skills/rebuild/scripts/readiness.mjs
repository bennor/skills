// Legacy configs retain their capped all-image wait. New configs opt into paintable readiness.
export async function waitForSettled(page, settleMs = 500, options = {}) {
  const images = options.images ?? "all";
  const timeoutMs = options.timeoutMs ?? 8000;
  if (!["all", "paintable"].includes(images) || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("Invalid readiness images policy or timeoutMs");
  }
  const started = performance.now();
  const report = await page.evaluate(async ({ images, timeoutMs }) => {
    const all = [...document.images];
    const inView = (image) => {
      const box = image.getBoundingClientRect();
      if (!image.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      let left = Math.max(0, box.left), right = Math.min(innerWidth, box.right);
      let top = Math.max(0, box.top), bottom = Math.min(innerHeight, box.bottom);
      for (let parent = image.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        const clip = parent.getBoundingClientRect();
        if (/^(hidden|clip|auto|scroll)$/.test(style.overflowX)) {
          left = Math.max(left, clip.left); right = Math.min(right, clip.right);
        }
        if (/^(hidden|clip|auto|scroll)$/.test(style.overflowY)) {
          top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom);
        }
      }
      return right > left && bottom > top;
    };
    const required = images === "all" ? all : all.filter((image) =>
      (image.currentSrc || image.getAttribute("src") || image.getAttribute("srcset"))
      && (image.loading !== "lazy" || image.complete || inView(image)));
    const pending = new Set(required);
    const failed = new Set();
    const cleanups = [];
    let fontsReady = false;
    let timer;
    const work = Promise.all([
      document.fonts.ready.then(() => { fontsReady = true; }),
      ...required.map(async (image) => {
        if (!image.complete) {
          await new Promise((resolve) => {
            const done = () => {
              image.removeEventListener("load", done);
              image.removeEventListener("error", done);
              resolve();
            };
            cleanups.push(done);
            image.addEventListener("load", done, { once: true });
            image.addEventListener("error", done, { once: true });
          });
        }
        if (images === "paintable") {
          try {
            if (!image.naturalWidth || !image.naturalHeight) throw new Error("Broken image");
            await image.decode();
          } catch {
            failed.add(image);
          }
        }
        pending.delete(image);
      }),
    ]).then(() => false);
    try {
      const timedOut = await Promise.race([
        work,
        new Promise((resolve) => { timer = setTimeout(() => resolve(true), timeoutMs); }),
      ]);
      return { images, timeoutMs, timedOut, fontsReady, requiredImages: required.length,
        deferredImages: all.length - required.length, pendingImages: pending.size, failedImages: failed.size };
    } finally {
      clearTimeout(timer);
      for (const cleanup of cleanups) cleanup();
    }
  }, { images, timeoutMs });
  report.waitMs = Math.round(performance.now() - started);
  if (images === "paintable" && (report.timedOut || report.failedImages)) {
    const error = new Error(`Readiness failed (${images}): timedOut=${report.timedOut}, pendingImages=${report.pendingImages}, failedImages=${report.failedImages}, fontsReady=${report.fontsReady}`);
    error.readiness = report;
    throw error;
  }
  await page.waitForTimeout(settleMs);
  return report;
}
