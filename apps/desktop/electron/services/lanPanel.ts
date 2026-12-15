// Single source of truth for the mobile/tablet LAN panel HTML.
// Kept free of literal backticks and `${` so String.raw matches prototype/lan-panel.html byte-for-byte.

export const PANEL_HTML = String.raw`<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<meta name="theme-color" content="#0b0d13">
<title>面试助手 · 实时面板</title>
<style>
  :root {
    --bg: #0b0d13;
    --surface: #141822;
    --surface-2: #1c2130;
    --surface-3: #252b3d;
    --border: rgba(255, 255, 255, 0.08);
    --border-strong: rgba(255, 255, 255, 0.14);
    --text: #eef1f7;
    --text-2: #949db5;
    --text-3: #646d85;
    --blue: #5282ff;
    --blue-soft: rgba(82, 130, 255, 0.14);
    --green: #32d74b;
    --green-soft: rgba(50, 215, 75, 0.14);
    --red: #ff453a;
    --red-soft: rgba(255, 69, 58, 0.14);
    --orange: #ff9f0a;
    --orange-soft: rgba(255, 159, 10, 0.14);
    --purple: #bf5af2;
    --purple-soft: rgba(191, 90, 242, 0.14);
    --teal: #64d2ff;
    --answer-fs: 15px;
    --bubble-fs: 14px;
    --radius: 14px;
    --shadow: 0 8px 28px rgba(0, 0, 0, 0.35);
    --header-h: 76px;
  }

  body.fs-sm { --answer-fs: 13.5px; --bubble-fs: 13px; }
  body.fs-lg { --answer-fs: 17px; --bubble-fs: 15.5px; }
  body.fs-xl { --answer-fs: 19px; --bubble-fs: 17px; }

  body.oled {
    --bg: #000000;
    --surface: #0a0b0f;
    --surface-2: #13151c;
    --surface-3: #1b1e28;
    background-image: none;
  }
  body.oled .header-meta,
  body.oled .status-wrap { display: none; }
  body.oled .header { padding-bottom: 8px; }

  * { margin: 0; padding: 0; box-sizing: border-box; -webkit-tap-highlight-color: transparent; }

  html, body {
    height: 100%;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif;
    background: var(--bg);
    color: var(--text);
    -webkit-font-smoothing: antialiased;
    overscroll-behavior-y: contain;
  }

  body {
    display: flex;
    flex-direction: column;
    min-height: 100dvh;
    background-image:
      radial-gradient(circle at 15% -10%, rgba(82, 130, 255, 0.08), transparent 45%),
      radial-gradient(circle at 85% 0%, rgba(191, 90, 242, 0.06), transparent 40%);
  }

  button, .tab { touch-action: manipulation; }

  /* ---- Header ---- */
  .header {
    position: sticky;
    top: 0;
    z-index: 20;
    background: rgba(11, 13, 19, 0.88);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    border-bottom: 1px solid var(--border);
    padding: max(10px, env(safe-area-inset-top)) 14px 8px;
  }
  body.oled .header { background: rgba(0, 0, 0, 0.92); }

  .header-inner {
    max-width: 1180px;
    margin: 0 auto;
  }

  .header-top {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .live-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--red);
    box-shadow: 0 0 0 3px var(--red-soft);
    flex-shrink: 0;
    animation: pulse-dot 1.6s ease-in-out infinite;
  }
  .live-dot.idle { background: var(--orange); box-shadow: 0 0 0 3px var(--orange-soft); }
  .live-dot.ended { background: var(--text-3); box-shadow: none; animation: none; }

  @keyframes pulse-dot {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.45; transform: scale(0.9); }
  }

  .header-role {
    font-size: 15px;
    font-weight: 650;
    letter-spacing: -0.01em;
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .icon-pill {
    height: 28px;
    padding: 0 8px;
    border-radius: 8px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    color: var(--text-2);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
  }
  .icon-pill:hover { background: var(--surface-3); color: var(--text); }
  .icon-pill.active { background: var(--blue-soft); color: var(--teal); border-color: rgba(82, 130, 255, 0.35); }

  .header-timer {
    font-size: 13.5px;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    color: var(--red);
    background: var(--red-soft);
    padding: 3px 9px;
    border-radius: 8px;
    letter-spacing: 0.02em;
  }
  .header-timer.idle { color: var(--text-2); background: var(--surface-2); }

  .header-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 6px;
    font-size: 11.5px;
    color: var(--text-2);
    overflow-x: auto;
    scrollbar-width: none;
    white-space: nowrap;
  }
  .header-meta::-webkit-scrollbar { display: none; }

  .meta-group {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .meta-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .meta-item b { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
  .meta-item.low-balance { color: var(--orange); }
  .meta-item.low-balance b { color: var(--orange); }
  .dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }

  /* ---- Status Bar ---- */
  .status-wrap {
    max-width: 1180px;
    width: 100%;
    margin: 0 auto;
    padding: 8px 14px 2px;
  }

  .status-bar {
    display: flex;
    align-items: center;
    gap: 7px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .status-bar::-webkit-scrollbar { display: none; }

  .chip {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 500;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--text-2);
  }
  .chip.green { color: var(--green); background: var(--green-soft); border-color: rgba(50, 215, 75, 0.22); }
  .chip.green .dot { background: var(--green); }
  .chip.blue { color: var(--teal); background: var(--blue-soft); border-color: rgba(82, 130, 255, 0.28); }
  .chip.blue .dot { background: var(--teal); animation: pulse-dot 1s infinite; }
  .chip.orange { color: var(--orange); background: var(--orange-soft); border-color: rgba(255, 159, 10, 0.24); }
  .chip.orange .dot { background: var(--orange); }
  .chip.clickable { cursor: pointer; }

  /* ---- Main Layout ---- */
  .main {
    flex: 1;
    width: 100%;
    max-width: 1180px;
    margin: 0 auto;
    padding: 6px 14px 124px;
    display: flex;
    flex-direction: column;
  }

  .tabs-wrap {
    position: sticky;
    top: var(--header-h);
    z-index: 19;
    padding: 4px 0 8px;
    background: linear-gradient(180deg, var(--bg) 78%, rgba(11, 13, 19, 0));
  }
  body.oled .tabs-wrap { background: linear-gradient(180deg, #000 78%, rgba(0, 0, 0, 0)); }

  .tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 4px;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
  }

  .tab {
    text-align: center;
    padding: 8px 10px;
    font-size: 13px;
    font-weight: 600;
    border-radius: 8px;
    color: var(--text-2);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    transition: background 0.18s, color 0.18s;
    user-select: none;
  }
  .tab.active { background: var(--blue); color: #fff; box-shadow: 0 2px 10px rgba(82, 130, 255, 0.3); }

  .badge {
    font-size: 11px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.12);
    color: inherit;
    font-variant-numeric: tabular-nums;
  }
  .tab.has-unread::after {
    content: "";
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--red);
  }

  .workspace {
    display: flex;
    flex-direction: column;
    gap: 16px;
    flex: 1;
  }

  .pane {
    display: flex;
    flex-direction: column;
    gap: 12px;
    position: relative;
  }
  .pane.hidden-mobile { display: none; }

  .pane-title {
    display: none;
    align-items: center;
    justify-content: space-between;
    font-size: 13px;
    font-weight: 650;
    color: var(--text-2);
    padding: 0 2px 4px;
  }

  /* ---- Answer Cards ---- */
  .answers { display: flex; flex-direction: column; gap: 12px; }

  .answer-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 14px 15px;
    transition: border-color 0.2s, box-shadow 0.2s, opacity 0.2s;
    animation: fade-up 0.2s ease-out;
  }
  .answer-card.old { opacity: 0.72; }
  .answer-card.old:hover, .answer-card.old.expanded { opacity: 1; }
  .answer-card.streaming {
    opacity: 1;
    border-color: rgba(82, 130, 255, 0.55);
    box-shadow: 0 0 0 1px rgba(82, 130, 255, 0.18), 0 8px 24px rgba(82, 130, 255, 0.08);
  }

  @keyframes fade-up {
    from { opacity: 0; transform: translateY(6px); }
    to { opacity: 1; transform: translateY(0); }
  }

  .answer-header {
    display: flex;
    align-items: center;
    gap: 7px;
    margin-bottom: 8px;
  }

  .answer-tag {
    font-size: 11px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 6px;
    letter-spacing: 0.02em;
    flex-shrink: 0;
  }
  .answer-tag.voice { background: var(--purple-soft); color: var(--purple); }
  .answer-tag.shot { background: var(--blue-soft); color: var(--teal); }
  .answer-tag.followup { background: var(--green-soft); color: var(--green); }
  .answer-tag.error { background: var(--red-soft); color: var(--red); }

  .answer-time {
    font-size: 11.5px;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
    margin-left: auto;
  }

  .card-btn {
    background: transparent;
    border: 1px solid var(--border);
    color: var(--text-2);
    border-radius: 7px;
    padding: 3px 8px;
    font-size: 11.5px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
  }
  .card-btn:hover { background: var(--surface-2); color: var(--text); border-color: var(--border-strong); }

  .answer-question {
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--text-2);
    background: var(--surface-2);
    border-left: 2.5px solid var(--purple);
    padding: 6px 10px;
    border-radius: 0 8px 8px 0;
    margin-bottom: 10px;
    word-break: break-word;
  }
  .answer-card.followup-card .answer-question { border-left-color: var(--green); }

  .answer-text {
    font-size: var(--answer-fs);
    line-height: 1.65;
    color: var(--text);
    word-break: break-word;
  }
  .answer-card.collapsed .answer-text {
    display: -webkit-box;
    -webkit-line-clamp: 4;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .answer-text p { margin-bottom: 8px; }
  .answer-text p:last-child { margin-bottom: 0; }
  .answer-text h3, .answer-text h4 {
    font-size: 1.04em;
    font-weight: 700;
    color: #fff;
    margin: 10px 0 6px;
  }
  .answer-text strong { color: var(--teal); font-weight: 650; }
  .answer-text em { color: #d6dce9; font-style: italic; }
  .answer-text blockquote {
    border-left: 2.5px solid var(--blue);
    padding: 4px 10px;
    margin: 6px 0;
    color: var(--text-2);
    background: rgba(82, 130, 255, 0.06);
    border-radius: 0 6px 6px 0;
  }
  .answer-text hr {
    border: 0;
    border-top: 1px solid var(--border);
    margin: 10px 0;
  }
  .answer-text ul, .answer-text ol { padding-left: 20px; margin: 6px 0; }
  .answer-text li { margin: 4px 0; color: #d6dce9; }
  .answer-text code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.88em;
    background: var(--surface-3);
    color: #9cdcfe;
    padding: 2px 5px;
    border-radius: 5px;
  }
  .code-wrap {
    background: #090b10;
    border: 1px solid var(--border);
    border-radius: 10px;
    margin: 8px 0;
    overflow: hidden;
  }
  .code-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 10px;
    background: rgba(255, 255, 255, 0.03);
    border-bottom: 1px solid var(--border);
    font-size: 11px;
    color: var(--text-3);
  }
  .code-copy {
    background: transparent;
    border: 1px solid var(--border);
    color: var(--text-2);
    border-radius: 5px;
    padding: 2px 7px;
    font-size: 11px;
    cursor: pointer;
  }
  .code-copy:hover { background: var(--surface-2); color: var(--text); }
  .answer-text pre {
    margin: 0;
    padding: 10px 12px;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    -webkit-overflow-scrolling: touch;
    font-size: 0.86em;
    line-height: 1.5;
  }
  .answer-text pre code { background: none; padding: 0; color: #d4e1ff; }

  .streaming-foot {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    margin-top: 8px;
    font-size: 12px;
    color: var(--teal);
  }
  .spinner {
    width: 13px;
    height: 13px;
    border-radius: 50%;
    border: 2px solid rgba(100, 210, 255, 0.25);
    border-top-color: var(--teal);
    animation: spin 0.7s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }

  /* ---- Transcript Bubbles ---- */
  .transcript-wrap { position: relative; display: flex; flex-direction: column; flex: 1; }
  .transcript { display: flex; flex-direction: column; gap: 10px; }

  .bubble {
    max-width: 88%;
    padding: 10px 13px;
    border-radius: 16px;
    font-size: var(--bubble-fs);
    line-height: 1.55;
    word-break: break-word;
    animation: fade-up 0.16s ease-out;
  }
  .bubble .who {
    font-size: 11px;
    font-weight: 650;
    margin-bottom: 4px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .bubble .who-time { font-weight: 400; color: var(--text-3); font-variant-numeric: tabular-nums; }
  .bubble.them {
    align-self: flex-start;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-bottom-left-radius: 4px;
  }
  .bubble.them .who { color: var(--purple); }
  .bubble.you {
    align-self: flex-end;
    background: var(--blue-soft);
    border: 1px solid rgba(82, 130, 255, 0.26);
    border-bottom-right-radius: 4px;
  }
  .bubble.you .who { color: var(--teal); }
  .bubble.live { opacity: 0.65; border-style: dashed; animation: none; }

  .floating-jump-btn {
    position: fixed;
    bottom: 84px;
    left: 50%;
    transform: translateX(-50%);
    background: var(--surface-3);
    color: var(--text);
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    padding: 7px 15px;
    font-size: 12px;
    font-weight: 600;
    box-shadow: var(--shadow);
    cursor: pointer;
    display: none;
    z-index: 22;
    white-space: nowrap;
  }
  .floating-jump-btn.show { display: inline-flex; align-items: center; gap: 5px; }
  .floating-jump-btn.accent { background: var(--blue); border-color: transparent; color: #fff; }

  /* ---- Empty State ---- */
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 52px 20px;
    color: var(--text-2);
    text-align: center;
    background: var(--surface);
    border: 1px dashed var(--border);
    border-radius: var(--radius);
  }
  .empty-icon { font-size: 30px; margin-bottom: 10px; opacity: 0.7; }
  .empty-text { font-size: 14px; line-height: 1.6; }
  .empty-sub { font-size: 12px; color: var(--text-3); margin-top: 4px; }

  /* ---- Bottom Controls & Ask Drawer ---- */
  .controls-bar {
    position: fixed;
    bottom: 0;
    left: 0;
    right: 0;
    z-index: 25;
    background: rgba(11, 13, 19, 0.92);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    border-top: 1px solid var(--border);
    padding: 8px 12px max(10px, env(safe-area-inset-bottom));
  }
  body.oled .controls-bar { background: rgba(0, 0, 0, 0.95); }

  .ask-drawer {
    max-width: 720px;
    margin: 0 auto 8px;
    display: none;
    flex-direction: column;
    gap: 7px;
  }
  .ask-drawer.show { display: flex; }

  .quick-chips {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .quick-chips::-webkit-scrollbar { display: none; }
  .quick-chip {
    flex-shrink: 0;
    background: var(--surface-2);
    border: 1px solid var(--border);
    color: var(--text-2);
    border-radius: 999px;
    padding: 5px 11px;
    font-size: 12px;
    cursor: pointer;
  }
  .quick-chip:hover { background: var(--surface-3); color: var(--text); }

  .ask-row {
    display: flex;
    gap: 7px;
    align-items: center;
  }
  .ask-input {
    flex: 1;
    min-width: 0;
    height: 40px;
    border-radius: 10px;
    border: 1px solid var(--border-strong);
    background: var(--surface);
    color: var(--text);
    padding: 0 12px;
    font-size: 16px;
    outline: none;
  }
  .ask-input:focus { border-color: var(--blue); }
  .ask-send {
    height: 40px;
    padding: 0 14px;
    border-radius: 10px;
    border: 0;
    background: var(--blue);
    color: #fff;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
  }
  .ask-send:disabled { opacity: 0.45; cursor: not-allowed; }

  .controls {
    max-width: 720px;
    margin: 0 auto;
    display: flex;
    gap: 6px;
  }
  .btn {
    flex: 1;
    min-width: 0;
    height: 42px;
    padding: 0 8px;
    border-radius: 11px;
    border: 1px solid var(--border);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    background: var(--surface-2);
    color: var(--text);
    transition: transform 0.1s, background 0.15s, opacity 0.15s;
    white-space: nowrap;
  }
  .btn:active { transform: scale(0.98); }
  .btn:hover:not(:disabled) { background: var(--surface-3); }
  .btn-primary {
    background: var(--blue);
    border-color: transparent;
    color: #fff;
  }
  .btn-primary:hover:not(:disabled) { background: #4171f2; }
  .btn-end {
    background: var(--red-soft);
    border-color: rgba(255, 69, 58, 0.3);
    color: var(--red);
    flex: 0.75;
  }
  .btn-end:hover:not(:disabled) { background: rgba(255, 69, 58, 0.22); }
  .btn.active-toggle { border-color: rgba(82, 130, 255, 0.45); color: var(--teal); background: var(--blue-soft); }
  .btn:disabled { opacity: 0.42; cursor: not-allowed; transform: none; }

  .btn-win {
    flex: 1.25;
    border-color: rgba(255, 255, 255, 0.16);
  }
  .btn-win.win-hidden {
    background: rgba(255, 159, 10, 0.18);
    border-color: rgba(255, 159, 10, 0.55);
    color: var(--orange);
  }
  .btn-win.win-hidden:hover:not(:disabled) {
    background: rgba(255, 159, 10, 0.26);
  }

  /* ---- Banners, Toasts, Modals ---- */
  .conn {
    position: fixed;
    top: max(12px, env(safe-area-inset-top));
    left: 50%;
    transform: translateX(-50%);
    background: var(--red);
    color: #fff;
    padding: 7px 14px;
    border-radius: 999px;
    font-size: 12.5px;
    font-weight: 600;
    z-index: 60;
    box-shadow: var(--shadow);
    display: none;
    white-space: nowrap;
  }
  .conn.show { display: flex; align-items: center; gap: 8px; }
  .conn-retry {
    background: rgba(255, 255, 255, 0.22);
    border: 0;
    color: #fff;
    border-radius: 999px;
    padding: 2px 8px;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
  }

  .toast {
    position: fixed;
    bottom: 84px;
    left: 50%;
    transform: translateX(-50%) translateY(10px);
    background: rgba(30, 35, 50, 0.96);
    border: 1px solid var(--border-strong);
    color: #fff;
    padding: 8px 16px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 500;
    z-index: 70;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s, transform 0.2s;
    box-shadow: var(--shadow);
    white-space: nowrap;
  }
  .toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }

  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 80;
    background: rgba(0, 0, 0, 0.65);
    backdrop-filter: blur(6px);
    display: none;
    align-items: flex-end;
    justify-content: center;
    padding: 16px;
  }
  .modal-backdrop.show { display: flex; }
  .modal-card {
    width: 100%;
    max-width: 400px;
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: 18px;
    padding: 20px;
    box-shadow: var(--shadow);
    animation: fade-up 0.18s ease-out;
  }
  .modal-title { font-size: 16px; font-weight: 700; margin-bottom: 6px; }
  .modal-desc { font-size: 13.5px; color: var(--text-2); line-height: 1.5; margin-bottom: 18px; }
  .modal-actions { display: flex; gap: 10px; }
  .modal-actions .btn { height: 42px; }
  .btn-danger-solid { background: var(--red); border-color: transparent; color: #fff; }

  .ended-overlay {
    position: fixed;
    inset: 0;
    z-index: 50;
    background: rgba(11, 13, 19, 0.94);
    backdrop-filter: blur(12px);
    display: none;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    gap: 12px;
    padding: 24px;
    text-align: center;
  }
  .ended-overlay.show { display: flex; }
  .ended-badge {
    width: 56px;
    height: 56px;
    border-radius: 16px;
    background: var(--green-soft);
    color: var(--green);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 28px;
  }
  .ended-overlay .text { font-size: 20px; font-weight: 700; }
  .ended-overlay .sub { font-size: 14px; color: var(--text-2); }

  /* ---- Tablet / Desktop Split View ---- */
  @media (min-width: 900px) {
    .header { padding: 12px 24px 10px; }
    .status-wrap { padding: 10px 24px 4px; }
    .main { padding: 10px 24px 116px; }
    .tabs-wrap { display: none; }
    .workspace {
      display: grid;
      grid-template-columns: minmax(0, 1.45fr) minmax(320px, 1fr);
      gap: 20px;
      align-items: start;
    }
    .pane.hidden-mobile { display: flex; }
    .pane-title { display: flex; }
    .transcript-scroll {
      max-height: calc(100dvh - 255px);
      overflow-y: auto;
      padding-right: 4px;
    }
    .floating-jump-btn {
      position: sticky;
      bottom: 12px;
      left: auto;
      transform: none;
      align-self: center;
    }
    .modal-backdrop { align-items: center; }
  }
</style>
</head>
<body>

<div class="conn" id="connBanner">
  <span>连接已断开，正在重连…</span>
  <button class="conn-retry" type="button" onclick="reconnectNow()">立即重连</button>
</div>
<div class="toast" id="toast"></div>

<div class="ended-overlay" id="endedOverlay">
  <div class="ended-badge">✓</div>
  <div class="text" id="endedTitle">面试已结束</div>
  <div class="sub" id="endedInfo"></div>
</div>

<div class="modal-backdrop" id="endModal" onclick="if(event.target===this)closeEndModal()">
  <div class="modal-card">
    <div class="modal-title">确定结束当前面试？</div>
    <div class="modal-desc">结束后将停止本地录音与计费，并保存本次面试记录。</div>
    <div class="modal-actions">
      <button class="btn" type="button" onclick="closeEndModal()">继续面试</button>
      <button class="btn btn-danger-solid" type="button" onclick="confirmEndInterview()">确认结束</button>
    </div>
  </div>
</div>

<header class="header" id="siteHeader">
  <div class="header-inner">
    <div class="header-top">
      <span class="live-dot" id="headerDot"></span>
      <span class="header-role" id="role">面试</span>
      <div class="header-actions">
        <button class="icon-pill" id="oledBtn" type="button" onclick="toggleOled()" title="纯黑专注模式">专注</button>
        <button class="icon-pill" id="fsBtn" type="button" onclick="cycleFontSize()" title="切换字号">字号 中</button>
        <span class="header-timer" id="timer">00:00</span>
      </div>
    </div>
    <div class="header-meta">
      <div class="meta-group">
        <span class="meta-item"><span class="dot" style="background:var(--green)"></span>已扣 <b id="cost">¥0.00</b></span>
        <span class="meta-item"><span class="dot" style="background:var(--blue)"></span>余额 <b id="balance">—</b></span>
        <span class="meta-item" id="remainWrap" style="display:none"><span class="dot" style="background:var(--orange)"></span>约 <b id="remainMin">—</b></span>
      </div>
      <span class="meta-item" id="connText"><span class="dot" style="background:var(--green)"></span><span>实时同步中</span></span>
    </div>
  </div>
</header>

<div class="status-wrap">
  <div class="status-bar">
    <div class="chip green" id="chipRecording"><span class="dot"></span><span id="chipRecText">录音中</span></div>
    <div class="chip orange clickable" id="chipWinHidden" style="display:none" onclick="sendCommand('toggle-window')" title="点击显示桌面端窗口"><span class="dot"></span><span>桌面窗口已隐藏 · 点此显示</span></div>
    <div class="chip blue" id="chipAnswering" style="display:none"><span class="dot"></span><span id="chipAnsText">AI 正在生成回答</span></div>
    <div class="chip orange clickable" id="chipHttpHint" style="display:none" onclick="dismissHttpHint()"><span class="dot"></span><span>HTTP 局域网模式，请保持手机常亮 ×</span></div>
    <div class="chip" id="chipDemo" style="display:none"><span class="dot" style="background:var(--purple)"></span><span>原型预览模式</span></div>
  </div>
</div>

<main class="main">
  <div class="tabs-wrap">
    <div class="tabs" role="tablist">
      <div class="tab active" id="tabAnswers" onclick="switchTab('answers')">
        <span>AI 回答</span>
        <span class="badge" id="ansCount">0</span>
      </div>
      <div class="tab" id="tabTranscript" onclick="switchTab('transcript')">
        <span>实时转写</span>
        <span class="badge" id="segCount">0</span>
      </div>
    </div>
  </div>

  <div class="workspace">
    <section class="pane" id="paneAnswers">
      <div class="pane-title">
        <span>AI 回答</span>
        <span class="badge" id="ansCountDesktop">0</span>
      </div>
      <div id="panel-answers" class="answers">
        <div class="empty" id="emptyAnswers">
          <div class="empty-icon">💬</div>
          <div class="empty-text">面试官提问后会自动生成回答</div>
          <div class="empty-sub">也可以点击下方「答上句」「截图」或「追问」</div>
        </div>
      </div>
      <button class="floating-jump-btn accent" id="scrollTopBtn" type="button" onclick="scrollAnswersToTop()">↑ 查看最新回答</button>
    </section>

    <section class="pane hidden-mobile" id="paneTranscript">
      <div class="pane-title">
        <span>实时转写</span>
        <span class="badge" id="segCountDesktop">0</span>
      </div>
      <div class="transcript-wrap">
        <div id="panel-transcript" class="transcript transcript-scroll">
          <div class="empty" id="emptyTranscript">
            <div class="empty-icon">🎙</div>
            <div class="empty-text">等待双方语音输入…</div>
            <div class="empty-sub">转写内容将实时同步到此面板</div>
          </div>
        </div>
        <button class="floating-jump-btn" id="scrollBottomBtn" type="button" onclick="scrollTranscriptToBottom(true)">↓ 最新转写</button>
      </div>
    </section>
  </div>
</main>

<div class="controls-bar" id="controls">
  <div class="ask-drawer" id="askDrawer">
    <div class="quick-chips">
      <button class="quick-chip" type="button" onclick="sendQuickAsk('请用更精简、口语化的方式再答一遍')">再精简点</button>
      <button class="quick-chip" type="button" onclick="sendQuickAsk('结合我的简历举一个具体的项目例子')">举项目例子</button>
      <button class="quick-chip" type="button" onclick="sendQuickAsk('给出关键代码示例或伪代码')">给代码示例</button>
      <button class="quick-chip" type="button" onclick="sendQuickAsk('面试官如果继续深挖底层原理该怎么答？')">深挖追问</button>
    </div>
    <form class="ask-row" onsubmit="submitAskForm(event)">
      <input class="ask-input" id="askInput" type="text" placeholder="输入追问或题目，桌面端不弹窗…" maxlength="500" autocomplete="off">
      <button class="ask-send" id="askSendBtn" type="submit">发送</button>
    </form>
  </div>
  <div class="controls">
    <button class="btn btn-win" type="button" onclick="sendCommand('toggle-window')" id="btnWindow" title="隐藏或显示桌面端窗口">
      <svg id="winIcon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
      <span id="winLabel">隐藏窗口</span>
    </button>
    <button class="btn" type="button" onclick="sendCommand('answer-last')" id="btnAnswerLast" title="立即回答面试官上一句话">
      <span>答上句</span>
    </button>
    <button class="btn btn-primary" type="button" onclick="sendCommand('screenshot')" id="btnScreenshot">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
      <span>截图</span>
    </button>
    <button class="btn" type="button" onclick="toggleAskDrawer()" id="btnAskToggle">
      <span>追问</span>
    </button>
    <button class="btn btn-end" type="button" onclick="openEndModal()">
      <span>结束</span>
    </button>
  </div>
</div>

<script>
(function() {
  const queryToken = new URLSearchParams(location.search).get('t') || '';
  if (queryToken) {
    try { sessionStorage.setItem('ia_panel_token', queryToken); } catch (_e) {}
    try {
      if (location.search && history.replaceState) {
        history.replaceState(null, '', location.pathname);
      }
    } catch (_e) {}
  }
  let savedToken = '';
  try { savedToken = sessionStorage.getItem('ia_panel_token') || ''; } catch (_e) {}
  const TOKEN = queryToken || savedToken;
  const IS_DEMO = (!TOKEN && location.protocol === 'file:') || (!TOKEN && !location.port);

  const BT = String.fromCharCode(96);
  const FENCE = BT + BT + BT;
  const RE_INLINE_CODE = new RegExp(BT + '([^' + BT + '\\n]+)' + BT, 'g');
  const RE_FENCE = new RegExp(FENCE + '([a-zA-Z0-9_-]*)\\n?([\\s\\S]*?)' + FENCE, 'g');
  const RE_FENCE_COUNT = new RegExp(FENCE, 'g');

  let currentTab = 'answers';
  let elapsed = 0;
  let elapsedTimer = null;
  let eventSource = null;
  let answerCount = 0;
  let segmentCount = 0;
  let autoScrollTranscript = true;
  let interviewEnded = false;
  let isBusy = false;
  let isRecording = true;
  let lastEventAt = Date.now();
  let pendingShotTimer = null;

  const rawTextMap = new Map();
  const renderedIds = new Set();
  const streamTimers = new Map();
  const dirtyRenderIds = new Set();
  const codeBlockTexts = new Map();
  let codeBlockSeq = 0;

  const fontSizes = ['sm', 'md', 'lg', 'xl'];
  const fontLabels = { sm: '字号 小', md: '字号 中', lg: '字号 大', xl: '字号 特大' };

  const END_REASONS = {
    user: '你已手动结束本次面试',
    balance: '余额已用完，面试已自动结束',
    heartbeat_timeout: '与服务器连接中断，面试已结束',
    logout: '账号在其他设备登录，面试已结束',
    admin: '面试已被管理员结束'
  };

  function syncHeaderHeight() {
    const h = document.getElementById('siteHeader');
    if (h) document.documentElement.style.setProperty('--header-h', h.offsetHeight + 'px');
  }
  syncHeaderHeight();
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(syncHeaderHeight).observe(document.getElementById('siteHeader'));
  } else {
    window.addEventListener('resize', syncHeaderHeight);
  }

  function initFontSize() {
    let saved = 'md';
    try { saved = localStorage.getItem('ia_panel_fs') || 'md'; } catch (_e) {}
    applyFontSize(fontSizes.indexOf(saved) >= 0 ? saved : 'md');
  }

  function applyFontSize(sz) {
    document.body.classList.remove('fs-sm', 'fs-lg', 'fs-xl');
    if (sz === 'sm') document.body.classList.add('fs-sm');
    if (sz === 'lg') document.body.classList.add('fs-lg');
    if (sz === 'xl') document.body.classList.add('fs-xl');
    document.getElementById('fsBtn').textContent = fontLabels[sz] || '字号 中';
    try { localStorage.setItem('ia_panel_fs', sz); } catch (_e) {}
  }

  window.cycleFontSize = function() {
    let cur = 'md';
    try { cur = localStorage.getItem('ia_panel_fs') || 'md'; } catch (_e) {}
    const next = fontSizes[(fontSizes.indexOf(cur) + 1) % fontSizes.length];
    applyFontSize(next);
  };

  function initOled() {
    let on = false;
    try { on = localStorage.getItem('ia_panel_oled') === '1'; } catch (_e) {}
    document.body.classList.toggle('oled', on);
    document.getElementById('oledBtn').classList.toggle('active', on);
    setTimeout(syncHeaderHeight, 20);
  }

  window.toggleOled = function() {
    const next = !document.body.classList.contains('oled');
    document.body.classList.toggle('oled', next);
    document.getElementById('oledBtn').classList.toggle('active', next);
    try { localStorage.setItem('ia_panel_oled', next ? '1' : '0'); } catch (_e) {}
    syncHeaderHeight();
    showToast(next ? '已开启纯黑专注模式' : '已恢复完整状态栏');
  };

  window.dismissHttpHint = function() {
    document.getElementById('chipHttpHint').style.display = 'none';
    try { sessionStorage.setItem('ia_hide_http_hint', '1'); } catch (_e) {}
  };

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(function() { el.classList.remove('show'); }, 2200);
  }

  function money(fen) {
    return fen == null ? '—' : '¥' + (fen / 100).toFixed(2);
  }

  function clock(s) {
    const sec = Math.max(0, Math.floor(s || 0));
    return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
  }

  function fmtTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function copyText(raw, onSuccess) {
    if (!raw) return;
    if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(raw).then(function() {
        onSuccess();
      }).catch(function() {
        legacyCopy(raw, onSuccess);
      });
      return;
    }
    legacyCopy(raw, onSuccess);
  }

  function legacyCopy(raw, onSuccess) {
    try {
      const ta = document.createElement('textarea');
      ta.value = raw;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, raw.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) onSuccess();
      else showToast('复制失败，请长按文字手动复制');
    } catch (_e) {
      showToast('当前浏览器不支持自动复制');
    }
  }

  function inlineMd(text) {
    let s = esc(text);
    s = s.replace(RE_INLINE_CODE, '<code>$1</code>');
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    return s;
  }

  function md(raw) {
    let text = String(raw == null ? '' : raw).replace(/\r\n/g, '\n');
    const fences = text.match(RE_FENCE_COUNT);
    if (fences && fences.length % 2 === 1) {
      text += '\n' + FENCE;
    }

    const codeBlocks = [];
    const placeholderText = text.replace(RE_FENCE, function(_, lang, code) {
      const idx = codeBlocks.length;
      const cleanCode = code.replace(/\n$/, '');
      const cid = 'cb-' + (++codeBlockSeq);
      codeBlockTexts.set(cid, cleanCode);
      if (codeBlockTexts.size > 300) {
        const oldest = codeBlockTexts.keys().next().value;
        codeBlockTexts.delete(oldest);
      }
      const label = esc(lang || 'code');
      codeBlocks.push(
        '<div class="code-wrap">' +
          '<div class="code-head"><span>' + label + '</span><button class="code-copy" type="button" data-cid="' + cid + '">复制代码</button></div>' +
          '<pre><code>' + esc(cleanCode) + '</code></pre>' +
        '</div>'
      );
      return '\x00CODE' + idx + '\x00';
    });

    const lines = placeholderText.split('\n');
    const out = [];
    let listType = null;
    let para = [];

    function flushPara() {
      if (!para.length) return;
      out.push('<p>' + para.map(inlineMd).join('<br>') + '</p>');
      para = [];
    }
    function closeList() {
      if (!listType) return;
      out.push('</' + listType + '>');
      listType = null;
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const codeMatch = line.match(/^\x00CODE(\d+)\x00$/);
      if (codeMatch) {
        flushPara();
        closeList();
        out.push(codeBlocks[Number(codeMatch[1])]);
        continue;
      }
      if (/^\s*$/.test(line)) {
        flushPara();
        closeList();
        continue;
      }
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
        flushPara();
        closeList();
        out.push('<hr>');
        continue;
      }
      const hMatch = line.match(/^#{1,4}\s+(.+)$/);
      if (hMatch) {
        flushPara();
        closeList();
        out.push('<h4>' + inlineMd(hMatch[1]) + '</h4>');
        continue;
      }
      const bqMatch = line.match(/^>\s?(.*)$/);
      if (bqMatch) {
        flushPara();
        closeList();
        out.push('<blockquote>' + inlineMd(bqMatch[1]) + '</blockquote>');
        continue;
      }
      const ulMatch = line.match(/^\s*[-*•]\s+(.+)$/);
      if (ulMatch) {
        flushPara();
        if (listType !== 'ul') { closeList(); listType = 'ul'; out.push('<ul>'); }
        out.push('<li>' + inlineMd(ulMatch[1]) + '</li>');
        continue;
      }
      const olMatch = line.match(/^\s*\d+[.)]\s+(.+)$/);
      if (olMatch) {
        flushPara();
        if (listType !== 'ol') { closeList(); listType = 'ol'; out.push('<ol>'); }
        out.push('<li>' + inlineMd(olMatch[1]) + '</li>');
        continue;
      }
      closeList();
      para.push(line);
    }
    flushPara();
    closeList();

    return out.join('').replace(/\x00CODE(\d+)\x00/g, function(_, idx) {
      return codeBlocks[Number(idx)] || '';
    });
  }

  function isSelectionInside(el) {
    try {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false;
      const anchor = sel.anchorNode;
      return Boolean(anchor && el.contains(anchor));
    } catch (_e) {
      return false;
    }
  }

  function renderCardBodySafely(card, html) {
    const body = card.querySelector('.answer-text');
    if (!body) return;
    if (isSelectionInside(body)) {
      dirtyRenderIds.add(card.id.replace(/^ans-/, ''));
      return;
    }
    const prevScrolls = Array.prototype.map.call(body.querySelectorAll('pre'), function(p) { return p.scrollLeft; });
    body.innerHTML = html;
    const nextPres = body.querySelectorAll('pre');
    for (let i = 0; i < nextPres.length && i < prevScrolls.length; i++) {
      nextPres[i].scrollLeft = prevScrolls[i];
    }
  }

  document.addEventListener('selectionchange', function() {
    if (!dirtyRenderIds.size) return;
    dirtyRenderIds.forEach(function(id) {
      const card = document.getElementById('ans-' + id);
      if (!card) { dirtyRenderIds.delete(id); return; }
      const body = card.querySelector('.answer-text');
      if (body && !isSelectionInside(body)) {
        dirtyRenderIds.delete(id);
        renderCardBodySafely(card, md(rawTextMap.get(id) || ''));
      }
    });
  });

  document.getElementById('panel-answers').addEventListener('click', function(e) {
    const btn = e.target && e.target.closest ? e.target.closest('.code-copy') : null;
    if (!btn) return;
    const cid = btn.getAttribute('data-cid');
    const code = codeBlockTexts.get(cid) || '';
    copyText(code, function() {
      btn.textContent = '已复制';
      showToast('代码已复制');
      setTimeout(function() { btn.textContent = '复制代码'; }, 1500);
    });
  });

  function updateCounts() {
    document.getElementById('ansCount').textContent = String(answerCount);
    document.getElementById('ansCountDesktop').textContent = String(answerCount);
    document.getElementById('segCount').textContent = String(segmentCount);
    document.getElementById('segCountDesktop').textContent = String(segmentCount);
  }

  function syncActionButtons() {
    const canAct = !interviewEnded && isRecording && !isBusy;
    document.getElementById('btnScreenshot').disabled = !canAct;
    document.getElementById('btnAnswerLast').disabled = !canAct;
    document.getElementById('askSendBtn').disabled = interviewEnded || isBusy;
  }

  window.switchTab = function(name) {
    currentTab = name;
    const isAns = name === 'answers';
    document.getElementById('tabAnswers').classList.toggle('active', isAns);
    document.getElementById('tabTranscript').classList.toggle('active', !isAns);
    if (isAns) {
      document.getElementById('tabAnswers').classList.remove('has-unread');
      document.getElementById('scrollBottomBtn').classList.remove('show');
    } else {
      document.getElementById('tabTranscript').classList.remove('has-unread');
      document.getElementById('scrollTopBtn').classList.remove('show');
    }
    document.getElementById('paneAnswers').classList.toggle('hidden-mobile', !isAns);
    document.getElementById('paneTranscript').classList.toggle('hidden-mobile', isAns);
    if (!isAns) scrollTranscriptToBottom(false);
  };

  function updateSessionChip(session, starting, billing) {
    const dot = document.getElementById('headerDot');
    const chip = document.getElementById('chipRecording');
    const txt = document.getElementById('chipRecText');
    const timerEl = document.getElementById('timer');

    if (billing && billing.status === 'ended') {
      isRecording = false;
      dot.className = 'live-dot ended';
      timerEl.classList.add('idle');
      chip.className = 'chip';
      txt.textContent = '已结束';
      syncActionButtons();
      return;
    }
    if (starting) {
      isRecording = false;
      dot.className = 'live-dot idle';
      timerEl.classList.add('idle');
      chip.className = 'chip orange';
      txt.textContent = (session && session.notice) ? session.notice : '模型准备中…';
      syncActionButtons();
      return;
    }
    const st = session && session.status;
    if (st === 'recording' || st === 'active' || !st) {
      isRecording = true;
      dot.className = 'live-dot';
      timerEl.classList.remove('idle');
      chip.className = 'chip green';
      txt.textContent = '录音中';
    } else {
      isRecording = false;
      dot.className = 'live-dot idle';
      timerEl.classList.add('idle');
      chip.className = 'chip orange';
      txt.textContent = (session && session.notice) || st;
    }
    syncActionButtons();
  }

  function updateWindowState(visible) {
    const btn = document.getElementById('btnWindow');
    const label = document.getElementById('winLabel');
    const icon = document.getElementById('winIcon');
    const chip = document.getElementById('chipWinHidden');
    if (visible === false) {
      btn.classList.add('win-hidden');
      label.textContent = '显示窗口';
      icon.innerHTML = '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>';
      btn.title = '桌面窗口当前已隐藏，点击显示';
      chip.style.display = 'inline-flex';
    } else {
      btn.classList.remove('win-hidden');
      label.textContent = '隐藏窗口';
      icon.innerHTML = '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>';
      btn.title = '桌面窗口当前已显示，点击隐藏';
      chip.style.display = 'none';
    }
  }

  function updateBilling(b) {
    if (!b) return;
    if (b.elapsedSeconds != null) {
      elapsed = b.elapsedSeconds;
      document.getElementById('timer').textContent = clock(elapsed);
    }
    document.getElementById('cost').textContent = money(b.costFen);
    document.getElementById('balance').textContent = money(b.balanceFen);
    const remainWrap = document.getElementById('remainWrap');
    if (b.balanceFen != null && b.billedMinutes > 0 && b.costFen > 0) {
      const rate = b.costFen / b.billedMinutes;
      const mins = Math.max(0, Math.floor(b.balanceFen / rate));
      document.getElementById('remainMin').textContent = mins + ' 分钟';
      remainWrap.style.display = 'inline-flex';
      remainWrap.classList.toggle('low-balance', mins <= 5);
    }
    if (b.status === 'ended') {
      interviewEnded = true;
      if (eventSource) { eventSource.close(); eventSource = null; }
      setConnected(true);
      document.getElementById('endedTitle').textContent = '面试已结束';
      const reasonText = (b.endReason && END_REASONS[b.endReason]) ? END_REASONS[b.endReason] + ' · ' : '';
      document.getElementById('endedInfo').textContent = reasonText + '时长 ' + clock(elapsed) + ' · 扣费 ' + money(b.costFen);
      document.getElementById('endedOverlay').classList.add('show');
      document.getElementById('controls').style.display = 'none';
      if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null; }
      syncActionButtons();
    }
  }

  function startTimer() {
    if (elapsedTimer) clearInterval(elapsedTimer);
    elapsedTimer = setInterval(function() {
      elapsed++;
      document.getElementById('timer').textContent = clock(elapsed);
    }, 1000);
  }

  function tagMeta(kind) {
    if (kind === 'screenshot') return { cls: 'shot', label: '截图识题' };
    if (kind === 'text') return { cls: 'followup', label: '追问回答' };
    if (kind === 'error') return { cls: 'error', label: '提示' };
    return { cls: 'voice', label: '语音回答' };
  }

  function refreshOldCardStyles() {
    const cards = document.querySelectorAll('#panel-answers .answer-card');
    for (let i = 0; i < cards.length; i++) {
      cards[i].classList.toggle('old', i > 0);
    }
  }

  function buildAnswerCard(id, kind, question, timestamp, streaming) {
    const meta = tagMeta(kind);
    const card = document.createElement('div');
    card.className = 'answer-card' + (kind === 'text' ? ' followup-card' : '') + (streaming ? ' streaming' : '');
    card.id = 'ans-' + id;

    const header = document.createElement('div');
    header.className = 'answer-header';

    const tag = document.createElement('span');
    tag.className = 'answer-tag ' + meta.cls;
    tag.textContent = meta.label;

    const timeEl = document.createElement('span');
    timeEl.className = 'answer-time';
    timeEl.textContent = fmtTime(timestamp || Date.now());

    const foldBtn = document.createElement('button');
    foldBtn.className = 'card-btn';
    foldBtn.type = 'button';
    foldBtn.textContent = '收起';
    foldBtn.onclick = function() {
      const next = !card.classList.contains('collapsed');
      card.classList.toggle('collapsed', next);
      card.classList.toggle('expanded', !next);
      foldBtn.textContent = next ? '展开' : '收起';
    };

    const copyBtn = document.createElement('button');
    copyBtn.className = 'card-btn';
    copyBtn.type = 'button';
    copyBtn.textContent = '复制';
    copyBtn.onclick = function() {
      copyText(rawTextMap.get(id) || '', function() {
        copyBtn.textContent = '已复制';
        showToast('已复制到剪贴板');
        setTimeout(function() { copyBtn.textContent = '复制'; }, 1500);
      });
    };

    header.appendChild(tag);
    header.appendChild(timeEl);
    header.appendChild(foldBtn);
    header.appendChild(copyBtn);
    card.appendChild(header);

    if (question && kind !== 'screenshot') {
      const qEl = document.createElement('div');
      qEl.className = 'answer-question';
      qEl.textContent = question;
      card.appendChild(qEl);
    }

    const body = document.createElement('div');
    body.className = 'answer-text';
    card.appendChild(body);

    if (streaming) {
      const foot = document.createElement('div');
      foot.className = 'streaming-foot';
      foot.innerHTML = '<span class="spinner"></span><span>正在生成…</span>';
      card.appendChild(foot);
    }
    return card;
  }

  function removePendingShotCard() {
    if (pendingShotTimer) { clearTimeout(pendingShotTimer); pendingShotTimer = null; }
    const el = document.getElementById('ans-pending-shot');
    if (el) el.remove();
  }

  function showPendingShotCard() {
    removePendingShotCard();
    const panel = document.getElementById('panel-answers');
    const empty = document.getElementById('emptyAnswers');
    if (empty) empty.remove();
    const card = document.createElement('div');
    card.className = 'answer-card streaming';
    card.id = 'ans-pending-shot';
    card.innerHTML =
      '<div class="answer-header"><span class="answer-tag shot">截图识题</span><span class="answer-time">' + fmtTime(Date.now()) + '</span></div>' +
      '<div class="streaming-foot" style="margin-top:0"><span class="spinner"></span><span>正在截取并识别屏幕内容…</span></div>';
    panel.prepend(card);
    refreshOldCardStyles();
    pendingShotTimer = setTimeout(removePendingShotCard, 30000);
  }

  function maybeNotifyNewAnswerOnScroll() {
    if (window.innerWidth < 900 && currentTab === 'answers' && window.scrollY > 180) {
      document.getElementById('scrollTopBtn').classList.add('show');
    }
  }

  window.scrollAnswersToTop = function() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    document.getElementById('scrollTopBtn').classList.remove('show');
  };

  function addAnswer(a) {
    if (!a || renderedIds.has(a.id)) return;
    if (a.kind === 'screenshot' || a.kind === 'error') removePendingShotCard();
    renderedIds.add(a.id);
    rawTextMap.set(a.id, a.text || '');
    const panel = document.getElementById('panel-answers');
    const empty = document.getElementById('emptyAnswers');
    if (empty) empty.remove();
    const card = buildAnswerCard(a.id, a.kind, a.question || '', a.timestamp, false);
    card.querySelector('.answer-text').innerHTML = md(a.text || '');
    panel.prepend(card);
    answerCount++;
    updateCounts();
    refreshOldCardStyles();
  }

  function addChunk(id, text, kind, question) {
    let card = document.getElementById('ans-' + id);
    if (!card) {
      renderedIds.add(id);
      rawTextMap.set(id, '');
      const panel = document.getElementById('panel-answers');
      const empty = document.getElementById('emptyAnswers');
      if (empty) empty.remove();
      card = buildAnswerCard(id, kind || 'auto', question || '', Date.now(), true);
      panel.prepend(card);
      answerCount++;
      updateCounts();
      refreshOldCardStyles();
      if (currentTab !== 'answers' && window.innerWidth < 900) {
        document.getElementById('tabAnswers').classList.add('has-unread');
      } else {
        maybeNotifyNewAnswerOnScroll();
      }
    }
    const nextRaw = (rawTextMap.get(id) || '') + text;
    rawTextMap.set(id, nextRaw);

    if (!streamTimers.has(id)) {
      streamTimers.set(id, setTimeout(function() {
        streamTimers.delete(id);
        const c = document.getElementById('ans-' + id);
        if (c) renderCardBodySafely(c, md(rawTextMap.get(id) || ''));
      }, 60));
    }
  }

  function finalizeAnswer(id, text, kind, question, timestamp) {
    if (kind === 'screenshot' || kind === 'error') removePendingShotCard();
    if (streamTimers.has(id)) {
      clearTimeout(streamTimers.get(id));
      streamTimers.delete(id);
    }
    dirtyRenderIds.delete(id);
    let card = document.getElementById('ans-' + id);
    const meta = tagMeta(kind);
    if (!card) {
      renderedIds.add(id);
      const panel = document.getElementById('panel-answers');
      const empty = document.getElementById('emptyAnswers');
      if (empty) empty.remove();
      card = buildAnswerCard(id, kind, question || '', timestamp || Date.now(), false);
      panel.prepend(card);
      answerCount++;
      updateCounts();
      refreshOldCardStyles();
      if (currentTab !== 'answers' && window.innerWidth < 900) {
        document.getElementById('tabAnswers').classList.add('has-unread');
      } else {
        maybeNotifyNewAnswerOnScroll();
      }
    } else {
      card.classList.remove('streaming');
      card.classList.toggle('followup-card', kind === 'text');
      const foot = card.querySelector('.streaming-foot');
      if (foot) foot.remove();
      const tag = card.querySelector('.answer-tag');
      if (tag) { tag.className = 'answer-tag ' + meta.cls; tag.textContent = meta.label; }
    }
    rawTextMap.set(id, text || '');
    renderCardBodySafely(card, md(text || ''));
  }

  function isTranscriptNearBottom() {
    if (window.innerWidth >= 900) {
      const panel = document.getElementById('panel-transcript');
      return panel.scrollHeight - panel.scrollTop - panel.clientHeight < 64;
    }
    return document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 120;
  }

  window.scrollTranscriptToBottom = function(force) {
    const panel = document.getElementById('panel-transcript');
    if (force || autoScrollTranscript) {
      autoScrollTranscript = true;
      if (window.innerWidth >= 900) panel.scrollTop = panel.scrollHeight;
      else window.scrollTo({ top: document.body.scrollHeight, behavior: force ? 'smooth' : 'auto' });
      document.getElementById('scrollBottomBtn').classList.remove('show');
    }
  };

  function handleTranscriptScroll() {
    if (window.innerWidth < 900 && currentTab !== 'transcript') return;
    if (isTranscriptNearBottom()) {
      autoScrollTranscript = true;
      document.getElementById('scrollBottomBtn').classList.remove('show');
    } else {
      autoScrollTranscript = false;
    }
  }

  window.addEventListener('scroll', function() {
    if (window.innerWidth < 900 && currentTab === 'answers' && window.scrollY <= 80) {
      document.getElementById('scrollTopBtn').classList.remove('show');
    }
    handleTranscriptScroll();
  }, { passive: true });
  document.getElementById('panel-transcript').addEventListener('scroll', handleTranscriptScroll, { passive: true });

  function updateInterimBubble(channel, text) {
    const side = channel === 'you' ? 'you' : 'them';
    const liveId = 'live-bubble-' + side;
    const panel = document.getElementById('panel-transcript');
    const existing = document.getElementById(liveId);

    if (!text || !text.trim()) {
      if (existing) existing.remove();
      return;
    }

    const empty = document.getElementById('emptyTranscript');
    if (empty) empty.remove();

    const wasNear = isTranscriptNearBottom();
    autoScrollTranscript = wasNear;

    let bubble = existing;
    if (!bubble) {
      bubble = document.createElement('div');
      bubble.id = liveId;
      bubble.className = 'bubble ' + side + ' live';
      const who = side === 'you' ? '🧑 我' : '🎙 面试官';
      bubble.innerHTML = '<div class="who"><span>' + who + '</span><span class="who-time">识别中…</span></div><div class="live-text"></div>';
      panel.appendChild(bubble);
    } else if (bubble.parentNode === panel) {
      panel.appendChild(bubble);
    }
    bubble.querySelector('.live-text').textContent = text;
    if (autoScrollTranscript) scrollTranscriptToBottom(false);
  }

  function addTranscript(seg, silent) {
    if (!seg || !seg.text) return;
    const side = seg.channel === 'you' ? 'you' : 'them';
    updateInterimBubble(side, '');

    const panel = document.getElementById('panel-transcript');
    const empty = document.getElementById('emptyTranscript');
    if (empty) empty.remove();

    const wasNear = isTranscriptNearBottom();
    autoScrollTranscript = wasNear;

    const who = side === 'you' ? '🧑 我' : '🎙 面试官';
    const bubble = document.createElement('div');
    bubble.className = 'bubble ' + side;
    bubble.innerHTML = '<div class="who"><span>' + who + '</span><span class="who-time">' + fmtTime(seg.timestamp) + '</span></div>' + esc(seg.text);

    const anyLive = panel.querySelector('.bubble.live');
    if (anyLive) panel.insertBefore(bubble, anyLive);
    else panel.appendChild(bubble);

    segmentCount++;
    updateCounts();

    if (!silent) {
      if (currentTab !== 'transcript' && window.innerWidth < 900) {
        document.getElementById('tabTranscript').classList.add('has-unread');
      }
      if (autoScrollTranscript) {
        scrollTranscriptToBottom(false);
      } else {
        document.getElementById('scrollBottomBtn').classList.add('show');
      }
    }
  }

  function resetLists() {
    renderedIds.clear();
    rawTextMap.clear();
    dirtyRenderIds.clear();
    streamTimers.forEach(function(t) { clearTimeout(t); });
    streamTimers.clear();
    removePendingShotCard();
    answerCount = 0;
    segmentCount = 0;
    document.getElementById('panel-answers').innerHTML = '<div class="empty" id="emptyAnswers"><div class="empty-icon">💬</div><div class="empty-text">面试官提问后会自动生成回答</div><div class="empty-sub">也可以点击下方「答上句」「截图」或「追问」</div></div>';
    document.getElementById('panel-transcript').innerHTML = '<div class="empty" id="emptyTranscript"><div class="empty-icon">🎙</div><div class="empty-text">等待双方语音输入…</div><div class="empty-sub">转写内容将实时同步到此面板</div></div>';
    updateCounts();
  }

  function setBusy(busy) {
    isBusy = Boolean(busy);
    document.getElementById('chipAnswering').style.display = isBusy ? 'inline-flex' : 'none';
    syncActionButtons();
  }

  function setConnected(ok) {
    document.getElementById('connBanner').classList.toggle('show', !ok && !interviewEnded);
    const connText = document.getElementById('connText');
    connText.innerHTML = ok
      ? '<span class="dot" style="background:var(--green)"></span><span>实时同步中</span>'
      : '<span class="dot" style="background:var(--red)"></span><span>连接断开</span>';
  }

  window.openEndModal = function() { document.getElementById('endModal').classList.add('show'); };
  window.closeEndModal = function() { document.getElementById('endModal').classList.remove('show'); };
  window.confirmEndInterview = function() { closeEndModal(); sendCommand('end'); };

  window.toggleAskDrawer = function() {
    const drawer = document.getElementById('askDrawer');
    const btn = document.getElementById('btnAskToggle');
    const next = !drawer.classList.contains('show');
    drawer.classList.toggle('show', next);
    btn.classList.toggle('active-toggle', next);
    if (next) {
      setTimeout(function() { document.getElementById('askInput').focus(); }, 60);
    }
  };

  window.sendQuickAsk = function(text) {
    sendCommand('ask', { text: text });
    document.getElementById('askDrawer').classList.remove('show');
    document.getElementById('btnAskToggle').classList.remove('active-toggle');
  };

  window.submitAskForm = function(e) {
    e.preventDefault();
    const input = document.getElementById('askInput');
    const text = input.value.trim();
    if (!text) return;
    sendCommand('ask', { text: text }).then(function(ok) {
      if (ok) {
        input.value = '';
        document.getElementById('askDrawer').classList.remove('show');
        document.getElementById('btnAskToggle').classList.remove('active-toggle');
      }
    });
  };

  window.sendCommand = async function(cmd, extra) {
    if (IS_DEMO) {
      if (cmd === 'screenshot') {
        showPendingShotCard();
        showToast('已发送截图指令（预览模式）');
        setTimeout(function() {
          finalizeAnswer('demo-shot-' + Date.now(), '**这是原型预览模式下的模拟截图回答。**\n- 自动识别屏幕代码或题目\n- 直接生成口述要点', 'screenshot', '屏幕截图', Date.now());
        }, 1200);
      } else if (cmd === 'answer-last') {
        showToast('已触发回答上一句（预览模式）');
      } else if (cmd === 'ask') {
        const q = (extra && extra.text) || '追问';
        finalizeAnswer('demo-ask-' + Date.now(), '**针对追问的精简回答示例。**\n- 用一句话先给结论\n- 再补充 1 个核心指标', 'text', q, Date.now());
      } else if (cmd === 'toggle-window') {
        const btn = document.getElementById('btnWindow');
        const nextHidden = !btn.classList.contains('win-hidden');
        updateWindowState(!nextHidden);
        showToast(nextHidden ? '已隐藏桌面端窗口（预览模式）' : '已显示桌面端窗口（预览模式）');
      } else if (cmd === 'end') {
        updateBilling({ status: 'ended', endReason: 'user', elapsedSeconds: elapsed, costFen: 120, balanceFen: 1880 });
      }
      return true;
    }
    try {
      const payload = Object.assign({ cmd: cmd }, extra || {});
      const res = await fetch('/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(function() { return {}; });
      if (!res.ok || data.ok === false) {
        showToast(data.error || ('指令执行失败 (' + res.status + ')'));
        return false;
      }
      if (cmd === 'screenshot') {
        showPendingShotCard();
        showToast('已触发截图识别');
      } else if (cmd === 'answer-last') {
        showToast('正在回答上一句话');
      } else if (cmd === 'ask') {
        showToast('已发送追问');
      } else if (cmd === 'toggle-window') {
        showToast('已切换桌面窗口');
      }
      return true;
    } catch (_e) {
      showToast('指令发送失败，请检查网络');
      return false;
    }
  };

  function connect() {
    if (interviewEnded) return;
    if (eventSource) { eventSource.close(); eventSource = null; }
    const es = new EventSource('/events?t=' + encodeURIComponent(TOKEN));
    eventSource = es;

    es.addEventListener('init', function(e) {
      lastEventAt = Date.now();
      const d = JSON.parse(e.data);
      document.getElementById('role').textContent = d.role || '面试';
      updateWindowState(d.windowVisible);
      setBusy(d.busy);
      updateBilling(d.billing);
      updateSessionChip(d.session, d.starting, d.billing);
      if (d.billing && d.billing.status === 'active') startTimer();

      const incomingAns = d.history || [];
      const incomingSegs = d.segments || [];
      const isReconnect = renderedIds.size > 0 || segmentCount > 0;
      if (!isReconnect || incomingAns.length < answerCount || incomingSegs.length < segmentCount) {
        resetLists();
        incomingAns.forEach(addAnswer);
        incomingSegs.forEach(function(s) { addTranscript(s, true); });
        if (autoScrollTranscript) scrollTranscriptToBottom(false);
      } else {
        incomingAns.forEach(addAnswer);
        for (let i = segmentCount; i < incomingSegs.length; i++) {
          addTranscript(incomingSegs[i], true);
        }
        if (autoScrollTranscript) scrollTranscriptToBottom(false);
      }

      if (d.interim) {
        Object.keys(d.interim).forEach(function(side) {
          if (d.interim[side]) updateInterimBubble(side, d.interim[side]);
        });
      }
    });

    es.addEventListener('state', function(e) {
      lastEventAt = Date.now();
      const d = JSON.parse(e.data);
      if (d.role) document.getElementById('role').textContent = d.role;
      updateWindowState(d.windowVisible);
      updateBilling(d.billing);
      updateSessionChip(d.session, d.starting, d.billing);
      if (d.billing && d.billing.status === 'active' && !elapsedTimer) startTimer();
    });

    es.addEventListener('answer', function(e) {
      lastEventAt = Date.now();
      const d = JSON.parse(e.data);
      finalizeAnswer(d.id, d.text, d.kind, d.question, d.timestamp);
    });

    es.addEventListener('chunk', function(e) {
      lastEventAt = Date.now();
      const d = JSON.parse(e.data);
      addChunk(d.id, d.text, d.kind, d.question);
    });

    es.addEventListener('transcript', function(e) {
      lastEventAt = Date.now();
      addTranscript(JSON.parse(e.data), false);
    });

    es.addEventListener('interim', function(e) {
      lastEventAt = Date.now();
      const d = JSON.parse(e.data);
      updateInterimBubble(d.channel, d.text);
    });

    es.addEventListener('busy', function(e) {
      lastEventAt = Date.now();
      setBusy(Boolean(JSON.parse(e.data).busy));
    });

    es.addEventListener('cleared', function() {
      lastEventAt = Date.now();
      resetLists();
    });

    es.onopen = function() {
      lastEventAt = Date.now();
      setConnected(true);
    };
    es.onerror = function() {
      if (!interviewEnded) setConnected(false);
    };
  }

  window.reconnectNow = function() {
    if (interviewEnded || IS_DEMO) return;
    connect();
    showToast('正在重新连接…');
  };

  function loadDemoData() {
    document.getElementById('chipDemo').style.display = 'inline-flex';
    document.getElementById('role').textContent = 'iOS 高级工程师 · 技术二面';
    updateBilling({ status: 'active', elapsedSeconds: 755, billedMinutes: 12, costFen: 120, balanceFen: 1880 });
    updateSessionChip({ status: 'recording' }, false, { status: 'active' });
    updateWindowState(true);
    startTimer();

    addAnswer({
      id: 'demo-3',
      kind: 'error',
      question: '',
      timestamp: Date.now() - 240000,
      text: '请求过于频繁，请稍候重试。'
    });
    addAnswer({
      id: 'demo-2',
      kind: 'screenshot',
      question: '屏幕截图',
      timestamp: Date.now() - 120000,
      text: '### LeetCode 146. LRU 缓存\n**核心思路：哈希表 + 双向链表，保证 ' + BT + 'get' + BT + ' 和 ' + BT + 'put' + BT + ' 均为 O(1) 时间复杂度。**\n- 哈希表 ' + BT + 'Map<Key, Node>' + BT + ' 负责 O(1) 定位节点\n- 双向链表维护最近使用顺序，表头最新、表尾最旧\n' + FENCE + 'swift\nfunc get(_ key: Int) -> Int {\n  guard let node = map[key] else { return -1 }\n  moveToHead(node)\n  return node.val\n}\n' + FENCE
    });
    addAnswer({
      id: 'demo-1',
      kind: 'auto',
      question: '说一下 Swift 的 runtime 和 Objective-C 的主要区别？',
      timestamp: Date.now() - 30000,
      text: '**Swift Runtime 更偏编译期静态优化，而 Objective-C 完全依赖动态消息派发。**\n1. 编译期生成 ' + BT + 'Type Metadata' + BT + '，多数方法走 V-Table 静态/虚表派发\n2. 协议一致性借助 ' + BT + 'Protocol Witness Table' + BT + ' 实现高效调用\n3. 引用计数采用侧表（Side Table）管理弱引用，避免悬空指针'
    });

    addTranscript({ channel: 'them', timestamp: Date.now() - 180000, text: '说一下 Swift 的 runtime 和 Objective-C 的主要区别？' }, true);
    addTranscript({ channel: 'you', timestamp: Date.now() - 150000, text: 'Swift 更偏向编译期确定类型布局与虚函数表派发，只有在标注 @objc 或 dynamic 时才走消息转发。' }, true);
    addTranscript({ channel: 'them', timestamp: Date.now() - 40000, text: '那谈谈你对 SwiftUI 状态管理以及 MVVM 的理解。' }, true);
    updateInterimBubble('them', '比如 StateObject 和 ObservedObject 的生命周期差异…');
  }

  async function requestWakeLock() {
    if (!window.isSecureContext || !('wakeLock' in navigator)) {
      let dismissed = false;
      try { dismissed = sessionStorage.getItem('ia_hide_http_hint') === '1'; } catch (_e) {}
      if (!dismissed && !IS_DEMO) {
        document.getElementById('chipHttpHint').style.display = 'inline-flex';
      }
      return;
    }
    try {
      await navigator.wakeLock.request('screen');
    } catch (_e) {}
  }

  initFontSize();
  initOled();
  requestWakeLock();

  document.addEventListener('visibilitychange', function() {
    if (document.visibilityState === 'visible') {
      requestWakeLock();
      if (!IS_DEMO && !interviewEnded) {
        if (!eventSource || eventSource.readyState === 2 || Date.now() - lastEventAt > 25000) {
          connect();
        }
      }
    }
  });

  if (IS_DEMO) loadDemoData();
  else connect();
})();
</script>
</body>
</html>
`;
