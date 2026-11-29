/**
 * ui-fb.js
 * @author Cak Sup
 * @created 2026-11-27 05:16
 * @description
 */

const ICONS = {
  success: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`,
  error: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`,
  info: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`
};

function ensureStyles() {
  if (document.getElementById("jec-ui-style")) return;
  const style = document.createElement("style");
  style.id = "jec-ui-style";
  style.textContent = `
    .jec-toast-wrap { position: fixed; bottom: 20px; right: 20px; z-index: 9999; display: flex; flex-direction: column; gap: 8px; max-width: 90vw; }
    .jec-toast { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-radius: 10px; color: #fff; font-family: system-ui, sans-serif; font-size: 14px; box-shadow: 0 6px 20px rgba(0,0,0,0.18); animation: jecSlideIn .25s ease; }
    .jec-toast.info { background: #1e293b; }
    .jec-toast.success { background: #15803d; }
    .jec-toast.error { background: #b91c1c; }
    .jec-confirm-bg { position: fixed; inset: 0; background: rgba(15,23,42,0.55); backdrop-filter: blur(3px); z-index: 10000; display: flex; align-items: center; justify-content: center; padding: 16px; }
    .jec-confirm-box { background: #fff; border-radius: 14px; max-width: 400px; width: 100%; padding: 20px; font-family: system-ui, sans-serif; box-shadow: 0 12px 32px rgba(0,0,0,0.22); }
    .jec-confirm-title { font-weight: 700; font-size: 16px; color: #0f172a; margin-bottom: 8px; }
    .jec-confirm-msg { font-size: 14px; color: #475569; margin-bottom: 18px; line-height: 1.5; }
    .jec-confirm-actions { display: flex; justify-content: flex-end; gap: 8px; }
    .jec-btn { padding: 8px 16px; border-radius: 8px; border: none; font-size: 14px; font-weight: 600; cursor: pointer; }
    .jec-btn-cancel { background: #e2e8f0; color: #334155; }
    .jec-btn-ok { background: #2563eb; color: #fff; }
    @keyframes jecSlideIn { from { transform: translateY(12px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
  `;
  document.head.appendChild(style);
}

export function showToast(message, type = "info", duration = 3200) {
  ensureStyles();
  let wrap = document.querySelector(".jec-toast-wrap");
  if (!wrap) {
    wrap = document.createElement("div");
    wrap.className = "jec-toast-wrap";
    document.body.appendChild(wrap);
  }

  const toast = document.createElement("div");
  toast.className = `jec-toast ${type}`;
  toast.innerHTML = `${ICONS[type] || ICONS.info}<span>${message}</span>`;
  wrap.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transition = "opacity .2s";
    setTimeout(() => toast.remove(), 220);
  }, duration);
}

export function showConfirm(title, message) {
  ensureStyles();
  return new Promise((resolve) => {
    const bg = document.createElement("div");
    bg.className = "jec-confirm-bg";
    bg.innerHTML = `
      <div class="jec-confirm-box">
        <div class="jec-confirm-title">${title}</div>
        <div class="jec-confirm-msg">${message}</div>
        <div class="jec-confirm-actions">
          <button class="jec-btn jec-btn-cancel" id="jecCancelBtn">Batal</button>
          <button class="jec-btn jec-btn-ok" id="jecOkBtn">Lanjutkan</button>
        </div>
      </div>
    `;
    document.body.appendChild(bg);

    const cleanup = (result) => {
      bg.remove();
      resolve(result);
    };

    bg.querySelector("#jecCancelBtn").onclick = () => cleanup(false);
    bg.querySelector("#jecOkBtn").onclick = () => cleanup(true);
  });
}
