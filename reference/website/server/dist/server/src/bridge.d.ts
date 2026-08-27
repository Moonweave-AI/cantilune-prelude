/**
 * The website bridge session — the authority side of ADR-0030.
 *
 * One WebSocket connection → one `BridgeSession`. The session boots a Cantilune
 * OS instance from the client's `configure` message using the SAME production
 * path the CLI uses (`createCliRuntimeBoot` + `createCliToolSet`), so every
 * provider/model the CLI supports works here unchanged. It then drives
 * `os.run()` on `run`, streaming every `AgentEvent` back over the socket —
 * including the full `TerminationAudit` alongside each `control_verdict`, and a
 * world snapshot after each committed turn.
 *
 * Side-effecting tools are gated by a `ToolApprover` that asks the browser;
 * ASK_USER verdicts forward and await. `stop` aborts via `AbortSignal` (E-Stop).
 *
 * The browser holds no execution authority. Keys live only in server memory.
 */
import type { WebSocket } from "ws";
import type { ClientMessage, ControlVerdictWire, ServerMessage } from "../../shared/protocol.js";
export interface BridgeSessionOptions {
    readonly socket: WebSocket;
    readonly send: (message: ServerMessage) => void;
}
export declare class BridgeSession {
    private readonly options;
    private boot;
    private loopLlm;
    private abortController;
    private runInProgress;
    private pendingApproval;
    private runMode;
    private alwaysAllow;
    private pendingAskUser;
    private currentTurn;
    private swarm;
    private swarmPollTimer;
    constructor(options: BridgeSessionOptions);
    /** The first message on connect: the provider catalog for the config UI. */
    private sendReady;
    handle(message: ClientMessage): Promise<void>;
    /** Boot the OS from the client's configuration, mirroring the CLI path. */
    private configure;
    /** Drive a real run. Streams every AgentEvent; forwards approval + ask_user. */
    private run;
    private stop;
    private swarmStart;
    private swarmStop;
    private stopSwarmPoll;
    private swarmActivate;
    private coerceManifest;
    private pushSwarmStatus;
    private onAgentEvent;
    private onAskUser;
    private resolveAskUser;
    private requestApproval;
    private resolveApproval;
    private pickWorkspace;
    private pushWorld;
    private buildLlmConfig;
    /**
     * OpenAI-compatible adapters defer header construction until the first run.
     * Check a known provider's credential here instead so a successful
     * `configured` event always means the composer can actually start a run.
     */
    private assertProviderCredential;
    private buildAuxAdapter;
    private toRunResultWire;
    private send;
    shutdown(): Promise<void>;
}
/** Project a runtime `ControlVerdict` (with its `TerminationAudit`) to the wire. */
export declare function verdictToWire(verdict: {
    readonly kind: string;
    readonly audit?: unknown;
    readonly recommendedAction?: string;
    readonly missingEvidence?: readonly string[];
    readonly question?: string;
    readonly options?: readonly string[];
    readonly reason?: string;
    readonly blocker?: string;
}): ControlVerdictWire;
//# sourceMappingURL=bridge.d.ts.map