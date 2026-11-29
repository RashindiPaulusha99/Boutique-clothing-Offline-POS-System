import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';

if (typeof globalThis.crypto === 'undefined') {
  globalThis.crypto = webcrypto;
}

// Node 17 does not expose CustomEvent globally, but Dexie dispatches it when
// closing/deleting databases. Keep the test environment compatible with the
// browser API without adding a runtime dependency.
if (typeof globalThis.CustomEvent === 'undefined') {
  globalThis.CustomEvent = class CustomEvent extends Event {
    constructor(type, options = {}) {
      super(type, options);
      this.detail = options.detail;
    }
  };
}
