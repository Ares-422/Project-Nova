// src/ui/LoadingScreen.js
//
// Controls the loading overlay from index.html: progress bar, step description
// and a comprehensible error view with "Try again". All methods
// are harmless when the overlay is missing (e.g. in the Electron overlay).

export class LoadingScreen {
  constructor(root = document.getElementById('loading-overlay')) {
    this.root = root;
    this.bar = root?.querySelector('[data-loading-bar]') ?? null;
    this.label = root?.querySelector('[data-loading-label]') ?? null;
    this.percent = root?.querySelector('[data-loading-percent]') ?? null;
    this.errorBox = root?.querySelector('[data-loading-error]') ?? null;
    this.fraction = 0;
  }

  /** @param {number} fraction 0..1 (never backwards) */
  set(fraction, text = null) {
    if (!this.root) return;
    this.fraction = Math.max(this.fraction, Math.min(1, fraction));
    const pct = Math.round(this.fraction * 100);
    if (this.bar) this.bar.style.width = `${pct}%`;
    if (this.percent) this.percent.textContent = `${pct} %`;
    const progressbar = this.root.querySelector('[role="progressbar"]');
    progressbar?.setAttribute('aria-valuenow', String(pct));
    if (text && this.label) this.label.textContent = text;
  }

  /** Shows an error message (textContent, no innerHTML - no escaping needed). */
  fail(err) {
    if (!this.root) return;
    this.root.classList.add('is-error');
    const message = describeLoadError(err);
    if (this.errorBox) {
      this.errorBox.hidden = false;
      const title = this.errorBox.querySelector('[data-error-title]');
      const detail = this.errorBox.querySelector('[data-error-detail]');
      if (title) title.textContent = message.title;
      if (detail) detail.textContent = message.detail;
    }
  }

  finish() {
    if (!this.root) return;
    this.set(1, 'Ready');
    this.root.style.opacity = '0';
    setTimeout(() => this.root?.remove(), 500);
  }
}

/** Translates common loading failures into actionable messages. */
export function describeLoadError(err) {
  const raw = String(err?.message ?? err ?? 'Unknown error');
  if (/HTTP 404/.test(raw)) {
    return {
      title: 'File not found',
      detail: `${raw}\nCheck the paths.vrm value in config/default.config.js and make sure the file exists.`,
    };
  }
  if (/Failed to fetch|NetworkError|Load failed/i.test(raw)) {
    return {
      title: 'Unable to load file',
      detail: `${raw}\nOpen the page through a web server (npm run dev) and make sure npm install has been run.`,
    };
  }
  if (/WebGL/i.test(raw)) {
    return {
      title: 'WebGL unavailable',
      detail: `${raw}\nEnable browser hardware acceleration or update your graphics driver.`,
    };
  }
  return { title: 'Startup failed', detail: raw };
}
