/* Shared request primitives. Also exported for dependency-free Node regression tests. */
(function (root) {
  'use strict';

  class ApiError extends Error {
    constructor(response, payload) {
      super(payload?.error?.message || `Не удалось выполнить запрос (${response.status}).`);
      this.name = 'ApiError';
      this.status = response.status;
      this.payload = payload;
    }
  }

  function aborted() {
    const error = new Error('Запрос больше не актуален.');
    error.name = 'AbortError';
    return error;
  }

  function createLatestRequest() {
    let version = 0;
    let controller;
    return {
      start() {
        controller?.abort();
        controller = new AbortController();
        const ownVersion = ++version;
        const ownController = controller;
        return { signal: controller.signal, isCurrent: () => version === ownVersion && !ownController.signal.aborted };
      },
      cancel() { version += 1; controller?.abort(); }
    };
  }

  function createSingleFlight() {
    let pending = null;
    return {
      get busy() { return pending !== null; },
      run(key, operation) {
        if (pending) {
          if (pending.key === key) return pending.promise;
          return Promise.reject(new Error('Дождитесь завершения текущего действия.'));
        }
        const entry = { key };
        pending = entry;
        entry.promise = Promise.resolve().then(operation).finally(() => {
          if (pending === entry) pending = null;
        });
        return entry.promise;
      }
    };
  }

  function createApiClient({ fetchImpl, getCsrfToken, getSessionVersion, onSessionExpired, timeoutMs = 15000 }) {
    return async function api(path, options = {}) {
      const method = options.method || 'GET';
      const publicAuth = /^\/api\/auth\/(csrf|login|register)\/$/.test(path);
      const sessionVersion = getSessionVersion();
      const controller = new AbortController();
      let timedOut = false;
      const cancel = () => controller.abort();
      if (options.signal?.aborted) throw aborted();
      options.signal?.addEventListener('abort', cancel, { once: true });
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
      const headers = { Accept: 'application/json', ...(options.headers || {}) };
      if (options.body) headers['Content-Type'] = 'application/json';
      if (!['GET', 'HEAD'].includes(method)) headers['X-CSRFToken'] = getCsrfToken();
      try {
        const response = await fetchImpl(path, { ...options, method, headers, credentials: 'same-origin', signal: controller.signal });
        const payload = await response.json().catch(() => null);
        // Even a transport that ignores abort must not commit an older session's data.
        if (controller.signal.aborted || (!publicAuth && sessionVersion !== getSessionVersion())) throw aborted();
        if (!response.ok) {
          if (!publicAuth && (response.status === 401 || (response.status === 403 && payload?.error?.code === 'csrf_failed'))) {
            onSessionExpired();
          }
          throw new ApiError(response, payload);
        }
        if (!payload || !Object.prototype.hasOwnProperty.call(payload, 'data')) {
          throw new Error('Сервер вернул некорректный ответ. Обновите данные и повторите проверку.');
        }
        return payload.data;
      } catch (error) {
        if (timedOut) throw new Error('Сервер не ответил вовремя. Проверьте соединение и обновите данные.');
        if (controller.signal.aborted || error.name === 'AbortError') throw aborted();
        if (error instanceof TypeError) throw new Error('Нет соединения с сервером. Проверьте сеть и запуск приложения.');
        throw error;
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', cancel);
      }
    };
  }

  const exports = { ApiError, createLatestRequest, createSingleFlight, createApiClient };
  if (typeof module !== 'undefined' && module.exports) module.exports = exports;
  else root.KomandnikIntegration = Object.freeze(exports);
})(typeof window !== 'undefined' ? window : globalThis);
