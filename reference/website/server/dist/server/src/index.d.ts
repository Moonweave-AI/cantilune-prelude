/**
 * Website bridge server entry — ADR-0030.
 *
 * Binds to localhost only. One WebSocket connection per browser tab → one
 * `BridgeSession` (one booted OS). Rejects non-loopback origins so a remote
 * page cannot drive the local harness.
 *
 * Unverified until run.
 */
export {};
//# sourceMappingURL=index.d.ts.map