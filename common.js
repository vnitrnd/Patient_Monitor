/* ==========================================================================
   Patient Monitor System: shared helpers
   Theme toggle, spectrum (FFT) maths, Chart.js factories, collapsible drawer.
   ========================================================================== */

/* ---------- Theme ---------- */
(function applySavedTheme() {
    try {
        if (localStorage.getItem('theme') === 'dark') {
            document.documentElement.setAttribute('data-theme', 'dark');
        }
    } catch (e) { /* storage may be blocked; fall back to light */ }
})();

function toggleTheme() {
    const html = document.documentElement;
    const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    html.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch (e) { /* ignore */ }
    if (window.PM) PM.restyleCharts();
}

/* ---------- Spectrum maths ---------- */
const PM = (function () {
    const registry = [];
    const MAX_SPECTRUM_HZ = 40; // spectrum shows 0 to min(this, half the measured sample rate)

    function cssVar(name) {
        return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    }

    /* In-place iterative radix-2 FFT. re and im are Float64Array of power-of-two length. */
    function fft(re, im) {
        const n = re.length;
        for (let i = 1, j = 0; i < n; i++) {
            let bit = n >> 1;
            for (; j & bit; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) {
                let t = re[i]; re[i] = re[j]; re[j] = t;
                t = im[i]; im[i] = im[j]; im[j] = t;
            }
        }
        for (let len = 2; len <= n; len <<= 1) {
            const ang = -2 * Math.PI / len;
            const wr = Math.cos(ang), wi = Math.sin(ang);
            for (let i = 0; i < n; i += len) {
                let cr = 1, ci = 0;
                for (let k = 0; k < len / 2; k++) {
                    const a = i + k, b = i + k + len / 2;
                    const xr = re[b] * cr - im[b] * ci;
                    const xi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - xr; im[b] = im[a] - xi;
                    re[a] += xr; im[a] += xi;
                    const t = cr * wr - ci * wi;
                    ci = cr * wi + ci * wr; cr = t;
                }
            }
        }
    }

    /*
     * Amplitude spectrum of an unevenly sampled signal.
     *   ts: sample times in seconds (increasing), vs: sample values.
     * Steps: resample onto an even grid, remove the straight-line trend,
     * apply a Hann window, zero-pad, FFT. Amplitudes are in the signal's own
     * units (a sine of amplitude A shows a peak of about A).
     * Returns { f, a, fs } or null when there is too little data.
     */
    function spectrum(ts, vs, fmaxCap) {
        const n = vs.length;
        if (n < 24) return null;
        const t0 = ts[0], T = ts[n - 1] - t0;
        if (!(T > 0.5)) return null;
        // Typical sample interval from the real timestamps. Gaps (dropped packets, pauses) are
        // ignored for this estimate, so they do not distort the frequency range; they are still
        // bridged by interpolation, because nothing was measured there.
        const dts = [];
        for (let k = 1; k < n; k++) { const d = ts[k] - ts[k - 1]; if (d > 0) dts.push(d); }
        if (dts.length < 8) return null;
        const sorted = Float64Array.from(dts).sort();
        const med = sorted[sorted.length >> 1];
        let dsum = 0, dcnt = 0;
        for (const d of dts) if (d <= 3 * med) { dsum += d; dcnt++; }
        const dt = dsum / dcnt;
        const fs = 1 / dt;
        const N = Math.max(24, Math.round(T / dt) + 1);

        // resample onto an even grid using the real timestamps
        const y = new Float64Array(N);
        let j = 0;
        for (let k = 0; k < N; k++) {
            const t = t0 + (k * T) / (N - 1);
            while (j < n - 2 && ts[j + 1] < t) j++;
            const span = ts[j + 1] - ts[j];
            const u = span > 0 ? Math.min(1, Math.max(0, (t - ts[j]) / span)) : 0;
            y[k] = vs[j] + u * (vs[j + 1] - vs[j]);
        }

        // least-squares line removal
        let sx = 0, sy = 0, sxx = 0, sxy = 0;
        for (let k = 0; k < N; k++) { sx += k; sy += y[k]; sxx += k * k; sxy += k * y[k]; }
        const den = N * sxx - sx * sx;
        const m = den ? (N * sxy - sx * sy) / den : 0;
        const c = (sy - m * sx) / N;

        let nfft = 1024;
        while (nfft < N * 2) nfft <<= 1;
        const re = new Float64Array(nfft), im = new Float64Array(nfft);
        let wsum = 0;
        for (let k = 0; k < N; k++) {
            const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (N - 1));
            re[k] = (y[k] - (m * k + c)) * w;
            wsum += w;
        }
        fft(re, im);

        const fmax = Math.min(fs / 2, fmaxCap || MAX_SPECTRUM_HZ);
        const bins = Math.floor((fmax * nfft) / fs);
        const f = new Float32Array(bins + 1), a = new Float32Array(bins + 1);
        for (let k = 0; k <= bins; k++) {
            f[k] = (k * fs) / nfft;
            a[k] = (2 * Math.hypot(re[k], im[k])) / wsum;
        }
        return { f, a, fs };
    }

    /* Strongest component between lo and hi Hz (default 0.5 to 5 Hz, i.e. 30 to 300 per minute). */
    function peak(spec, lo = 0.5, hi = 5) {
        if (!spec) return null;
        let best = -1, bi = -1;
        for (let k = 1; k < spec.f.length - 1; k++) {
            if (spec.f[k] < lo || spec.f[k] > hi) continue;
            if (spec.a[k] > best) { best = spec.a[k]; bi = k; }
        }
        if (bi < 0) return null;
        // parabolic refinement
        const a0 = spec.a[bi - 1], a1 = spec.a[bi], a2 = spec.a[bi + 1];
        const d = a0 - 2 * a1 + a2;
        const shift = d !== 0 ? (0.5 * (a0 - a2)) / d : 0;
        const df = spec.f[1] - spec.f[0];
        return { hz: spec.f[bi] + shift * df, amp: a1 };
    }

    /* ---------- Chart.js factories ---------- */
    const GAP_SECONDS = 0.25;
    function xOf(pt) { return pt.parsed && typeof pt.parsed.x === 'number' ? pt.parsed.x : pt.raw.x; }

    function applyDefaults() {
        if (!window.Chart) return;
        Chart.defaults.font.family = "'Instrument Sans', system-ui, sans-serif";
        Chart.defaults.font.size = 11;
        Chart.defaults.animation = false;
    }

    function axisStyle(title) {
        return {
            title: { display: !!title, text: title, color: cssVar('--tick'), font: { size: 11 }, padding: { top: 2, bottom: 0 } },
            ticks: { color: cssVar('--tick'), maxTicksLimit: 8, padding: 6 },
            grid: { color: cssVar('--grid'), drawTicks: false },
            border: { color: cssVar('--rule') }
        };
    }

    function timeChart(canvas, colorVar) {
        applyDefaults();
        const color = cssVar(colorVar);
        const chart = new Chart(canvas.getContext('2d'), {
            type: 'line',
            // points are {x: seconds, y: value}, placed at their real timestamps (no assumed sample spacing)
            data: { labels: [], datasets: [{
                data: [], parsing: false, normalized: true, borderColor: color, borderWidth: 1.8, pointRadius: 0, tension: 0, fill: false,
                // do not draw a line across a stall in the data: nothing was measured there
                segment: { borderColor: ctx => (xOf(ctx.p1) - xOf(ctx.p0) > GAP_SECONDS ? 'transparent' : undefined) }
            }] },
            options: {
                responsive: true, maintainAspectRatio: false, animation: false,
                layout: { padding: { right: 6 } },
                plugins: { legend: { display: false }, tooltip: { enabled: false } },
                scales: { x: Object.assign(axisStyle('Time (s)'), { type: 'linear', min: 0, max: 6 }), y: Object.assign(axisStyle(''), { grace: '12%' }) }
            }
        });
        registry.push({ chart, colorVar, kind: 'time', title: 'Time (s)' });
        return chart;
    }

    function spectrumChart(canvas, colorVar) {
        applyDefaults();
        const color = cssVar(colorVar);
        const chart = new Chart(canvas.getContext('2d'), {
            type: 'line',
            data: { datasets: [{ data: [], parsing: false, normalized: true, borderColor: color, backgroundColor: color + '33', borderWidth: 1.6, pointRadius: 0, tension: 0, fill: 'origin' }] },
            options: {
                responsive: true, maintainAspectRatio: false, animation: false,
                layout: { padding: { right: 6 } },
                plugins: { legend: { display: false }, tooltip: { enabled: false } },
                scales: {
                    x: Object.assign(axisStyle('Frequency (Hz)'), { type: 'linear', min: 0, max: 20 }),
                    y: Object.assign(axisStyle(''), { beginAtZero: true, grace: '8%' })
                }
            }
        });
        registry.push({ chart, colorVar, kind: 'spectrum', title: 'Frequency (Hz)' });
        return chart;
    }

    /* Fix the visible time span of a waveform chart. */
    function setTimeWindow(chart, min, max) {
        chart.options.scales.x.min = min;
        chart.options.scales.x.max = max;
    }

    /* Push a computed spectrum into a spectrum chart. */
    function showSpectrum(chart, spec) {
        const ds = chart.data.datasets[0];
        if (!spec) { ds.data = []; chart.update('none'); return; }
        const pts = new Array(spec.f.length);
        for (let k = 0; k < pts.length; k++) pts[k] = { x: spec.f[k], y: spec.a[k] };
        ds.data = pts;
        chart.options.scales.x.max = Math.ceil(spec.f[spec.f.length - 1] * 10 - 1e-6) / 10;
        chart.update('none');
    }

    function peakText(pk) {
        if (!pk) return 'peak not found';
        return 'peak ' + pk.hz.toFixed(2) + ' Hz (' + Math.round(pk.hz * 60) + ' per min)';
    }

    function restyleCharts() {
        registry.forEach(({ chart, colorVar, title }) => {
            const color = cssVar(colorVar);
            const ds = chart.data.datasets[0];
            ds.borderColor = color;
            if (ds.backgroundColor) ds.backgroundColor = color + '33';
            ['x', 'y'].forEach(ax => {
                const s = chart.options.scales[ax];
                s.ticks.color = cssVar('--tick');
                s.grid.color = cssVar('--grid');
                s.border.color = cssVar('--rule');
                if (s.title) s.title.color = cssVar('--tick');
            });
            chart.update('none');
        });
    }

    /* ---------- Collapsible patient drawer ---------- */
    function setupDrawer(layoutId, buttonId) {
        const layout = document.getElementById(layoutId);
        const btn = document.getElementById(buttonId);
        function set(open) {
            layout.dataset.drawer = open ? 'open' : 'closed';
            btn.setAttribute('aria-expanded', String(open));
            btn.title = open ? 'Hide patient details' : 'Show patient details';
            btn.querySelector('.label').textContent = open ? 'Hide details' : 'Show details';
            btn.classList.toggle('active', !open);
            // let the grid finish animating, then make sure charts re-measure
            setTimeout(() => window.dispatchEvent(new Event('resize')), 260);
        }
        btn.addEventListener('click', () => set(layout.dataset.drawer === 'closed'));
        set(true);
        return { open: () => set(true), close: () => set(false), isOpen: () => layout.dataset.drawer !== 'closed' };
    }

    return { cssVar, fft, spectrum, peak, setTimeWindow, timeChart, spectrumChart, showSpectrum, peakText, restyleCharts, setupDrawer };
})();
