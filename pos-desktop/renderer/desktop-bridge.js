/**
 * Desktop bridge bootstrap — loaded before the app bundle.
 * No-op in the browser; active only inside the Electron shell where the
 * preload exposes `window.sapienDesktop`.
 *
 * On desktop the POS backend is an embedded local API on 127.0.0.1, which is
 * reachable even when the machine has no internet. The app's offline gates
 * key off `navigator.onLine`, so we report "online" for local operations.
 * Internet connectivity to the optional remote sync server is tracked
 * separately via /api/v1/desktop/remote-state.
 */
(function () {
  try {
    if (typeof window === "undefined" || !window.sapienDesktop) return;
    var nav = window.Navigator && window.Navigator.prototype;
    if (nav) {
      Object.defineProperty(nav, "onLine", {
        get: function () { return true; },
        configurable: true,
      });
    }
  } catch (e) { /* never break app boot */ }
})();
