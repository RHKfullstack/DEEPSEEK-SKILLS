/** Owns shared realtime test helpers: async polling, raw WebSocket client and CSV/line helpers. */

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitFor(predicate, { timeoutMs = 4000, intervalMs = 10, label = "condition" } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  throw new Error(`waitFor timeout: ${label}${lastError ? ` (${lastError.message})` : ""}`);
}

/** Opens a real WebSocket with the Node 24 global client and completes the hello handshake. */
export async function connectRaw(url, { name = "raw-peer" } = {}) {
  const ws = new WebSocket(url);
  const messages = [];
  ws.addEventListener("message", (event) => {
    try {
      messages.push(JSON.parse(typeof event.data === "string" ? event.data : String(event.data)));
    } catch {
      // Ignore non-JSON frames in the test collector.
    }
  });
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("raw websocket error")), { once: true });
  });
  ws.send(JSON.stringify({ type: "hello", name }));
  const welcome = await waitFor(() => messages.find((message) => message.type === "welcome"), { label: "raw welcome" });
  return {
    ws,
    messages,
    welcome,
    send(object) {
      ws.send(JSON.stringify(object));
    },
    sendText(text) {
      ws.send(text);
    },
    waitForMessage(predicate, options = {}) {
      return waitFor(() => messages.find(predicate), options);
    },
    async close() {
      if (ws.readyState === 2 || ws.readyState === 3) return;
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 300);
        ws.addEventListener("close", () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
        ws.close(1000, "test_done");
      });
    },
  };
}

export function lineCountOf(text) {
  return text.split(/\r?\n/).length;
}
