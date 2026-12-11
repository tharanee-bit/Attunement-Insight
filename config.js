const AttunementInsightConfig = (() => {
  const configuredValues =
    window.ATTUNEMENT_INSIGHT_CONFIG && typeof window.ATTUNEMENT_INSIGHT_CONFIG === 'object'
      ? window.ATTUNEMENT_INSIGHT_CONFIG
      : {};

  function readString(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function resolveApiBase() {
    const configuredApiBase = readString(configuredValues.apiBase);

    if (configuredApiBase) {
      return configuredApiBase.replace(/\/+$/, '');
    }

    return '';
  }

  function resolveAppUrl(configuredPath, fallbackPath) {
    const configuredValue = readString(configuredPath);
    const pathToUse = configuredValue || fallbackPath;
    return new URL(pathToUse, window.location.href).toString();
  }

  const currentPath = window.location.pathname || '/';
  const viewingHtmlFile = /\.html?$/i.test(currentPath);
  const defaultLearnerPath = viewingHtmlFile ? './index.html' : '/';
  const defaultAdminPath = viewingHtmlFile ? './admin.html' : '/admin.html';

  return Object.freeze({
    apiBase: resolveApiBase(),
    learnerAppUrl: resolveAppUrl(configuredValues.learnerAppPath, defaultLearnerPath),
    adminAppUrl: resolveAppUrl(configuredValues.adminAppPath, defaultAdminPath)
  });
})();

window.AttunementInsightConfig = AttunementInsightConfig;

export { AttunementInsightConfig };
