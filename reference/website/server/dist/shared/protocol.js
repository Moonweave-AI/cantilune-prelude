/**
 * Shared WebSocket protocol + types for the Cantilune website harness bridge.
 *
 * The browser is a view + control surface; the Node backend is the authority.
 * This module is imported by both `@cantilune/website-server` and
 * `@cantilune/website-client`, so it must not import `node:*` or any
 * Cantilune package that does. It re-declares the shapes of the runtime types
 * the wire carries, so the client never needs to depend on `@cantilune/boot`.
 *
 * ADR-0030. Unverified until a real run streams these over the socket.
 */
export {};
//# sourceMappingURL=protocol.js.map