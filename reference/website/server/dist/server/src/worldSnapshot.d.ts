/**
 * Project a runtime `CollaborationSnapshot` to the wire shape the browser
 * renders. Reuses the CLI's `snapshotToData` so the world panel and `/world`
 * agree exactly. ADR-0030.
 */
import type { CollaborationSnapshot } from "@cantilune/core";
import type { WorldSnapshotWire } from "../../shared/protocol.js";
export declare function toWorldSnapshotWire(snapshot: CollaborationSnapshot): WorldSnapshotWire;
//# sourceMappingURL=worldSnapshot.d.ts.map