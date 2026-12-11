declare const chrome: {
  runtime: {
    onMessage: {
      addListener: (
        listener: (
          message: unknown,
          sender: unknown,
          sendResponse: (response: unknown) => void,
        ) => boolean | void,
      ) => void;
    };
  };
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isSnapshotMessage(message)) return;

  void fetch("http://127.0.0.1:8765/snapshot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(message.snapshot),
  })
    .then((response) => {
      if (!response.ok && response.status !== 204) {
        throw new Error(`Bridge returned HTTP ${response.status}`);
      }
      sendResponse({ ok: true });
    })
    .catch((error: unknown) => {
      sendResponse({ error: String(error) });
    });

  return true;
});

function isSnapshotMessage(
  message: unknown,
): message is { type: "snapshot"; snapshot: Record<string, unknown> } {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === "snapshot" &&
    "snapshot" in message &&
    typeof message.snapshot === "object" &&
    message.snapshot !== null
  );
}
