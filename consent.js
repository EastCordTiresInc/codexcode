(() => {
  const STORAGE_KEY = 'eastcord_cookie_consent_v1';

  function readChoice() {
    try {
      const value = String(localStorage.getItem(STORAGE_KEY) || '').trim();
      return value === 'accepted' || value === 'rejected' ? value : '';
    } catch (error) {
      return '';
    }
  }

  function writeChoice(value) {
    try {
      localStorage.setItem(STORAGE_KEY, value);
    } catch (error) {
      // Ignore storage failures and keep the banner usable.
    }
    window.EastCordConsent = {
      choice: value,
      analyticsAllowed: value === 'accepted',
    };
    document.dispatchEvent(new CustomEvent('eastcord:consent', { detail: window.EastCordConsent }));
  }

  function setBannerOffset(banner) {
    const height = banner && !banner.hidden ? Math.ceil(banner.getBoundingClientRect().height) : 0;
    document.documentElement.style.setProperty('--cookie-banner-offset', `${height}px`);
    document.body.classList.toggle('cookie-banner-open', height > 0);
  }

  function hideBanner() {
    const banner = document.querySelector('[data-cookie-banner]');
    if (banner) banner.hidden = true;
    setBannerOffset(banner);
  }

  function showBanner() {
    let banner = document.querySelector('[data-cookie-banner]');
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'cookie-banner';
      banner.dataset.cookieBanner = '1';
      banner.setAttribute('role', 'dialog');
      banner.setAttribute('aria-labelledby', 'cookie-banner-title');
      banner.innerHTML = `
        <p id="cookie-banner-title">EastCord Tires uses essential cookies and browser storage for login, cart, and checkout. Optional analytics will load only if you accept. Read the <a href="/cookie-policy/">Cookie Policy</a>.</p>
        <div class="cookie-banner-actions">
          <button class="cookie-banner-accept" type="button" data-cookie-accept>Accept optional cookies</button>
          <button class="cookie-banner-reject" type="button" data-cookie-reject>Reject optional cookies</button>
        </div>
      `;
      document.body.appendChild(banner);
      banner.querySelector('[data-cookie-accept]').addEventListener('click', () => {
        writeChoice('accepted');
        hideBanner();
      });
      banner.querySelector('[data-cookie-reject]').addEventListener('click', () => {
        writeChoice('rejected');
        hideBanner();
      });
    }
    banner.hidden = false;
    setBannerOffset(banner);
    window.requestAnimationFrame(() => setBannerOffset(banner));
  }

  function addPolicySettingsButton() {
    if (!/\/cookie-policy\/?$/.test(location.pathname)) return;
    const section = document.querySelector('.policy-contact');
    if (!section || section.querySelector('[data-cookie-settings]')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button button-secondary cookie-settings-button';
    button.dataset.cookieSettings = '1';
    button.textContent = 'Change cookie choice';
    button.addEventListener('click', showBanner);
    section.appendChild(button);
  }

  function start() {
    const choice = readChoice();
    window.EastCordConsent = {
      choice,
      analyticsAllowed: choice === 'accepted',
    };
    addPolicySettingsButton();
    if (!choice) showBanner();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
