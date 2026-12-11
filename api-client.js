async function extractRequestErrorMessage(response, fallbackMessage) {
  try {
    const contentType = response.headers.get('content-type') || '';

    if (contentType.includes('application/json')) {
      const data = await response.json();
      return data?.detail || data?.error?.message || fallbackMessage;
    }

    const text = await response.text();
    return text || fallbackMessage;
  } catch (error) {
    return fallbackMessage;
  }
}

function buildAuthError() {
  const authError = new Error('Login required.');
  authError.isAuthError = true;
  return authError;
}

async function handleUnauthorizedResponse(response) {
  if (response.status !== 401) {
    return;
  }

  await window.AttunementInsightAuth.handleUnauthorized();
  throw buildAuthError();
}

async function requestWithAuth(url, options = {}, fallbackMessage = 'Request failed.') {
  const requestHeaders = {
    ...(options.headers || {})
  };

  let response;
  try {
    response = await fetch(url, {
      ...options,
      credentials: 'include',
      headers: requestHeaders
    });
  } catch (error) {
    const networkError = new Error(fallbackMessage);
    networkError.isNetworkError = true;
    networkError.cause = error;
    throw networkError;
  }

  await handleUnauthorizedResponse(response);

  if (!response.ok) {
    const requestError = new Error(await extractRequestErrorMessage(response, fallbackMessage));
    requestError.status = response.status;
    requestError.isHttpError = true;
    throw requestError;
  }

  return response;
}

async function fetchJson(url, options = {}, fallbackMessage = 'Request failed.') {
  const response = await requestWithAuth(url, options, fallbackMessage);
  return response.json();
}

async function fetchBlobResponse(url, options = {}, fallbackMessage = 'Request failed.') {
  const response = await requestWithAuth(url, options, fallbackMessage);
  return {
    blob: await response.blob(),
    headers: response.headers
  };
}

export {
  extractRequestErrorMessage,
  fetchBlobResponse,
  fetchJson,
  requestWithAuth
};
