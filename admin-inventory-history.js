(() => {
  const ADMIN_EMAIL = 'info@eastcordtires.ca';
  const els = {
    chrome: document.querySelector('[data-admin-chrome]'),
    staffEmail: document.querySelector('[data-admin-staff-email]'),
    loading: document.querySelector('[data-admin-loading]'),
    gate: document.querySelector('[data-admin-gate]'),
    gateMessage: document.querySelector('[data-admin-gate-message]'),
    dashboard: document.querySelector('[data-admin-dashboard]'),
    status: document.querySelector('[data-admin-status]'),
    log: document.querySelector('[data-admin-inventory-log]'),
  };

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showGate(message) {
    if (els.loading) els.loading.hidden = true;
    if (els.dashboard) els.dashboard.hidden = true;
    if (els.chrome) els.chrome.hidden = true;
    if (els.gate) els.gate.hidden = false;
    if (els.gateMessage && message) els.gateMessage.textContent = message;
  }

  function showDashboard(email = '') {
    if (els.loading) els.loading.hidden = true;
    if (els.gate) els.gate.hidden = true;
    if (els.dashboard) els.dashboard.hidden = false;
    if (els.chrome) els.chrome.hidden = false;
    if (els.staffEmail) els.staffEmail.textContent = email || ADMIN_EMAIL;
  }

  function setStatus(message, tone = '') {
    if (!els.status) return;
    els.status.textContent = message;
    els.status.dataset.tone = tone;
  }

  function renderLogs(logs, ready) {
    if (!els.log) return;
    if (ready === false) {
      els.log.innerHTML = '<p class="admin-inventory-log-empty">History could not be loaded from the database.</p>';
      return;
    }
    const rows = Array.isArray(logs) ? logs : [];
    if (!rows.length) {
      els.log.innerHTML = '<p class="admin-inventory-log-empty">No changes yet. A quantity save on the inventory page will show up here.</p>';
      return;
    }
    const body = rows.map((entry) => `
      <tr>
        <td>${escapeHtml(entry.when)}</td>
        <td>${escapeHtml(entry.staff)}</td>
        <td><code class="admin-tire-id">${escapeHtml(entry.id)}</code> ${escapeHtml(entry.tire)}</td>
        <td>${escapeHtml(entry.change)}</td>
        <td>${escapeHtml(entry.where)}</td>
      </tr>
    `).join('');
    els.log.innerHTML = `
      <table class="admin-inventory-log-table">
        <thead>
          <tr>
            <th>When</th>
            <th>Staff</th>
            <th>Tire</th>
            <th>Change</th>
            <th>Where</th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    `;
  }

  async function loadHistory(email) {
    const token = await window.EastCordAccount?.getAccessToken?.();
    if (!token) {
      showGate('Log in with the EastCord staff account to open the admin dashboard.');
      return;
    }

    setStatus('Loading history...');
    const response = await fetch('/.netlify/functions/admin-used-inventory?history=1', {
      headers: { Authorization: `Bearer ${token}` },
    });
    let payload = {};
    try {
      payload = await response.json();
    } catch (error) {
      payload = {};
    }

    if (response.status === 401 || response.status === 403) {
      showGate(payload.message || 'This account is not allowed to open the admin dashboard.');
      return;
    }
    if (!response.ok) {
      setStatus(payload.message || 'History could not be loaded.', 'error');
      return;
    }

    showDashboard(email);
    const logs = Array.isArray(payload.logs) ? payload.logs : [];
    renderLogs(logs, payload.historyReady);
    setStatus(payload.historyReady === false
      ? (payload.message || 'History could not be loaded.')
      : `${logs.length} change${logs.length === 1 ? '' : 's'}.`);
  }

  async function initialize() {
    if (!window.EastCordAccount?.isAuthConfigured?.()) {
      showGate('Staff login is not configured yet.');
      return;
    }
    const profile = await window.EastCordAccount.getCurrentProfile?.();
    const email = String(profile?.email || '').trim().toLowerCase();
    const isStaff = window.EastCordAccount.isStaffAdminEmail?.(email) || email === ADMIN_EMAIL;
    if (!email) {
      showGate('Log in with info@eastcordtires.ca to open the admin dashboard.');
      return;
    }
    if (!isStaff) {
      showGate('Only the EastCord staff account can open this page.');
      return;
    }
    showDashboard(email);
    await loadHistory(email);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
  } else {
    initialize();
  }
})();
