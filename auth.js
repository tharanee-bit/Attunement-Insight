const AttunementInsightAuth = (() => {
  const ATTUNEMENT_INSIGHT_CONFIG = window.AttunementInsightConfig || {};
  const API_BASE = ATTUNEMENT_INSIGHT_CONFIG.apiBase || '';
  const state = {
    initialized: false,
    appReady: false,
    loginFormBound: false,
    logoutBound: false,
    onAuthenticated: null,
    onLoggedOut: null
  };

  function getElement(id) {
    return document.getElementById(id);
  }

  function getAuthUrl(path) {
    return `${API_BASE}${path}`;
  }

  async function readErrorMessage(response, fallbackMessage) {
    try {
      const contentType = response.headers.get('content-type') || '';

      if (contentType.includes('application/json')) {
        const data = await response.json();
        return data?.detail || fallbackMessage;
      }

      const text = await response.text();
      return text || fallbackMessage;
    } catch (error) {
      return fallbackMessage;
    }
  }

  function setAuthStatus(message, isError = false) {
    const authStatus = getElement('authStatus');
    if (!authStatus) {
      return;
    }

    authStatus.textContent = message || '';
    authStatus.classList.toggle('is-error', Boolean(isError && message));
  }

  function showLoginGate() {
    const authGate = getElement('authGate');
    const appShell = getElement('appShell');

    authGate?.classList.remove('is-hidden');
    appShell?.classList.add('is-hidden');
  }

  function showAppShell() {
    const authGate = getElement('authGate');
    const appShell = getElement('appShell');

    authGate?.classList.add('is-hidden');
    appShell?.classList.remove('is-hidden');
    requestAnimationFrame(() => {
      appShell?.classList.add('is-entering');
      appShell?.addEventListener('animationend', () => {
        appShell?.classList.remove('is-entering');
      }, { once: true });
    });
  }

  async function performLogin(username, password) {
    const response = await fetch(getAuthUrl('/auth/login'), {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ username, password })
    });

    if (!response.ok) {
      throw new Error(await readErrorMessage(response, 'Could not sign in.'));
    }

    return response.json();
  }

  async function fetchSession() {
    const response = await fetch(getAuthUrl('/auth/session'), {
      credentials: 'include'
    });

    if (!response.ok) {
      throw new Error(await readErrorMessage(response, 'Could not verify your session.'));
    }

    return response.json();
  }

  async function logout(options = {}) {
    try {
      await fetch(getAuthUrl('/auth/logout'), {
        method: 'POST',
        credentials: 'include'
      });
    } catch (error) {
      // Ignore logout transport failures and still reset the local UI.
    }

    state.appReady = false;

    if (typeof state.onLoggedOut === 'function') {
      await state.onLoggedOut();
    }

    showLoginGate();
    setAuthStatus(options.message || 'You signed out.', Boolean(options.isError));
    getElement('authPasswordInput')?.focus();
  }

  async function handleUnauthorized(message = 'Your session ended. Log in again.') {
    await logout({ message, isError: true });
  }

  function bindLoginForm() {
    const loginForm = getElement('authLoginForm');
    if (!loginForm || state.loginFormBound) {
      return;
    }

    state.loginFormBound = true;
    loginForm.addEventListener('submit', async function (event) {
      event.preventDefault();

      const username = getElement('authUsernameInput')?.value.trim() || '';
      const password = getElement('authPasswordInput')?.value || '';

      setAuthStatus('Signing in...');

      try {
        await performLogin(username, password);
        showAppShell();
        setAuthStatus('');

        if (typeof state.onAuthenticated === 'function') {
          await state.onAuthenticated({ freshLogin: true });
        }
      } catch (error) {
        showLoginGate();
        setAuthStatus(error.message || 'Could not sign in.', true);
      }
    });
  }

  function bindLogoutButtons() {
    if (state.logoutBound) {
      return;
    }

    state.logoutBound = true;
    document.querySelectorAll('#logoutButton').forEach(function (button) {
      button.addEventListener('click', function () {
        logout({ message: 'You signed out.' });
      });
    });
  }

  async function initialize(options = {}) {
    state.onAuthenticated = options.onAuthenticated || null;
    state.onLoggedOut = options.onLoggedOut || null;

    bindLoginForm();
    bindLogoutButtons();
    showLoginGate();
    setAuthStatus('Checking session...');

    try {
      const session = await fetchSession();

      if (!session?.authenticated) {
        setAuthStatus('');
        getElement('authUsernameInput')?.focus();
        return;
      }

      showAppShell();
      setAuthStatus('');

      if (typeof state.onAuthenticated === 'function') {
        await state.onAuthenticated({ freshLogin: false });
      }
    } catch (error) {
      showLoginGate();
      setAuthStatus(error.message || 'Could not reach the login service.', true);
    }
  }

  return {
    initialize,
    handleUnauthorized
  };
})();

window.AttunementInsightAuth = AttunementInsightAuth;

export { AttunementInsightAuth };
