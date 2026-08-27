/**
 * Project a runtime `CollaborationSnapshot` to the wire shape the browser
 * renders. Reuses the CLI's `snapshotToData` so the world panel and `/world`
 * agree exactly. ADR-0030.
 */
import { snapshotToData } from "@cantilune/cli/lib";
export function toWorldSnapshotWire(snapshot) {
    return snapshotToData(snapshot);
}
//# sourceMappingURL=worldSnapshot.js.map