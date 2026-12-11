import { fetchJson as fetchJsonWithAuth } from './api-client.js';

function fetchJson(url, errorMessage) {
  return fetchJsonWithAuth(url, {}, errorMessage);
}

export { fetchJson };
