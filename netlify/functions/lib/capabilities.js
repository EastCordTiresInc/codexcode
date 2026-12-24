const capabilities = Object.freeze({
  mobileService: true,
});

function mobileServiceEnabled() {
  return capabilities.mobileService === true;
}

module.exports = {
  mobileService: capabilities.mobileService,
  mobileServiceEnabled,
};
