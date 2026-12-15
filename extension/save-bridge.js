(() => {
  const marker = Symbol.for("pokecatch-helper.save-bridge");
  const prototype = Storage.prototype;
  if (prototype[marker]) return;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "setItem");
  if (!descriptor?.value) return;
  const original = descriptor.value;
  let scheduled = false;
  function setItem(key, value) {
    const result = Reflect.apply(original, this, arguments);
    try {
      if (this === window.localStorage && key === "gachamon-save-v1" && !scheduled) {
        scheduled = true;
        queueMicrotask(() => {
          scheduled = false;
          document.dispatchEvent(new Event("pokecatch-helper-save-written"));
        });
      }
    } catch {}
    return result;
  }
  Object.defineProperty(prototype, "setItem", { ...descriptor, value: setItem });
  Object.defineProperty(prototype, marker, { value: true });
})();
