(function () {
  // 1. Intercept Vite HMR WebSocket so it cleanly satisfies Vite dev client without connection errors
  var OrigWebSocket = window.WebSocket;
  if (OrigWebSocket) {
    window.WebSocket = function (url, protocols) {
      // Never intercept actual app WebSockets like /live-ws, /transcribe-ws, and /api/live-vision
      if (
        typeof url === 'string' &&
        (url.indexOf('live-ws') !== -1 ||
          url.indexOf('transcribe-ws') !== -1 ||
          url.indexOf('live-vision') !== -1)
      ) {
        return new OrigWebSocket(url, protocols);
      }
      var isHmr = false;
      if (protocols === 'vite-hmr' || (Array.isArray(protocols) && protocols.indexOf('vite-hmr') !== -1)) {
        isHmr = true;
      } else if (typeof url === 'string' && (url.indexOf('token=') !== -1 || url.indexOf('vite') !== -1)) {
        isHmr = true;
      }
      if (isHmr) {
        var listeners = {};
        var mockWs = {
          readyState: 1, // OPEN
          OPEN: 1,
          CLOSED: 3,
          CLOSING: 2,
          CONNECTING: 0,
          addEventListener: function (event, handler) {
            if (!listeners[event]) listeners[event] = [];
            listeners[event].push(handler);
            if (event === 'open') {
              setTimeout(function () {
                try { handler({ type: 'open' }); } catch (e) {}
              }, 0);
            }
          },
          removeEventListener: function (event, handler) {
            if (listeners[event]) {
              listeners[event] = listeners[event].filter(function (h) { return h !== handler; });
            }
          },
          dispatchEvent: function (evt) {
            var list = listeners[evt.type] || [];
            for (var i = 0; i < list.length; i++) {
              try { list[i](evt); } catch (e) {}
            }
            return true;
          },
          send: function () {},
          close: function () {},
        };
        return mockWs;
      }
      return new OrigWebSocket(url, protocols);
    };
    window.WebSocket.prototype = OrigWebSocket.prototype;
    window.WebSocket.OPEN = OrigWebSocket.OPEN;
    window.WebSocket.CLOSED = OrigWebSocket.CLOSED;
    window.WebSocket.CLOSING = OrigWebSocket.CLOSING;
    window.WebSocket.CONNECTING = OrigWebSocket.CONNECTING;
  }

  // 2. Intercept console.error for benign Vite dev HMR notices in AI Studio sandbox
  var origConsoleError = console.error;
  console.error = function () {
    var str = '';
    for (var i = 0; i < arguments.length; i++) {
      var a = arguments[i];
      str += ' ' + (a && a.message ? a.message : (a && a.stack ? a.stack : String(a)));
    }
    if (
      str.indexOf('WebSocket') !== -1 &&
      (str.indexOf('[vite]') !== -1 || str.indexOf('closed without opened') !== -1 || str.indexOf('failed to connect') !== -1)
    ) {
      return;
    }
    return origConsoleError.apply(console, arguments);
  };

  // 3. Catch window unhandled rejections / error events ONLY for Vite HMR WebSocket disconnects
  window.addEventListener(
    'error',
    function (event) {
      var msg = event && event.message ? String(event.message) : '';
      if (msg.indexOf('[vite]') !== -1 && (msg.indexOf('WebSocket') !== -1 || msg.indexOf('closed without opened') !== -1)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return true;
      }
    },
    true
  );
  window.addEventListener(
    'unhandledrejection',
    function (event) {
      var reason = event && event.reason ? String(event.reason.message || event.reason) : '';
      if (reason.indexOf('[vite]') !== -1 && (reason.indexOf('WebSocket') !== -1 || reason.indexOf('closed without opened') !== -1)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true
  );
})();
