(() => {
  const capabilities = Object.freeze({
    mobileService: true,
  });

  function mobileServiceEnabled() {
    return capabilities.mobileService === true;
  }

  function applyMobileServiceOption(button) {
    if (!button) return;
    const enabled = mobileServiceEnabled();
    button.disabled = !enabled;
    button.setAttribute('aria-disabled', enabled ? 'false' : 'true');
    const detail = button.querySelector('span');
    if (!detail) return;
    detail.textContent = enabled
      ? (button.dataset.mobileDetail || detail.textContent)
      : 'Coming soon';
  }

  function applyMobileServiceOptions(root = document) {
    root.querySelectorAll('[data-install-location-option="mobile"]').forEach(applyMobileServiceOption);
  }

  window.EastCordCapabilities = {
    mobileService: capabilities.mobileService,
    mobileServiceEnabled,
    applyMobileServiceOption,
    applyMobileServiceOptions,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => applyMobileServiceOptions(), { once: true });
  } else {
    applyMobileServiceOptions();
  }
})();
