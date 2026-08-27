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
import { createAdapter, createEmbedder, getProvider, listProviders } from "@cantilune/adapter";
import { statSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import { createCliRuntimeBoot, createCliToolSet, createSwarmController, } from "@cantilune/cli/lib";
import { pickDirectory } from "./pickDirectory.js";
import { toWorldSnapshotWire } from "./worldSnapshot.js";
export class BridgeSession {
    options;
    boot;
    loopLlm;
    abortController;
    runInProgress = false;
    pendingApproval;
    runMode = "execute";
    alwaysAllow = false;
    pendingAskUser;
    currentTurn = 0;
    swarm;
    swarmPollTimer;
    constructor(options) {
        this.options = options;
        this.sendReady();
    }
    /** The first message on connect: the provider catalog for the config UI. */
    sendReady() {
        const providers = listProviders().map((entry) => ({
            slug: entry.slug,
            tier: entry.tier,
            defaultBaseUrl: entry.defaultBaseUrl,
            envKeyName: entry.envKeyName,
        }));
        const ready = { type: "ready", providers };
        this.options.send(ready);
    }
    async handle(message) {
        switch (message.type) {
            case "configure":
                await this.configure(message);
                break;
            case "run":
                await this.run(message);
                break;
            case "askUser:reply":
                this.resolveAskUser(message);
                break;
            case "approve":
                this.resolveApproval(message);
                break;
            case "setMode":
                this.runMode = message.mode;
                if (message.mode !== "execute")
                    this.alwaysAllow = false;
                break;
            case "pickWorkspace":
                void this.pickWorkspace();
                break;
            case "stop":
                this.stop();
                break;
            case "swarm:start":
                this.swarmStart();
                break;
            case "swarm:stop":
                this.swarmStop();
                break;
            case "swarm:activate":
                await this.swarmActivate(message);
                break;
            case "swarm:status":
                this.pushSwarmStatus();
                break;
            case "inspect":
                this.send({
                    type: "error",
                    scope: "transport",
                    message: "inspect not yet implemented (S5)",
                });
                break;
        }
    }
    /** Boot the OS from the client's configuration, mirroring the CLI path. */
    async configure(request) {
        try {
            this.assertProviderCredential(request, request.provider);
            const loopLlmConfig = this.buildLlmConfig(request, request.provider, request.model);
            const loopLlm = createAdapter(loopLlmConfig);
            this.loopLlm = loopLlm;
            const contractLlm = this.buildAuxAdapter(request, request.contractProvider, request.contractModel);
            const judgeLlm = this.buildAuxAdapter(request, request.judgeProvider, request.judgeModel);
            const embedder = createEmbedder(loopLlmConfig) ?? undefined;
            const toolApprover = {
                requestApproval: (approval) => this.requestApproval(approval),
            };
            const requestedWorkspace = request.workspace?.trim();
            const workspace = requestedWorkspace !== undefined && requestedWorkspace.length > 0
                ? resolvePath(requestedWorkspace)
                : undefined;
            if (workspace !== undefined &&
                !statSync(workspace, { throwIfNoEntry: false })?.isDirectory()) {
                throw new Error(`workspace is not an accessible directory: ${workspace}`);
            }
            const toolSet = createCliToolSet({
                ...(workspace !== undefined ? { workingDirectory: workspace } : {}),
                filesystem: workspace !== undefined,
                shell: workspace !== undefined,
                ...(request.mcpServers !== undefined ? { mcpServers: request.mcpServers } : {}),
                ...(request.searchProvider !== undefined ? { searchProvider: request.searchProvider } : {}),
                // Local-dev: run tools on the host with the approval gate as the safety
                // boundary. The user opts into sandbox via env when Docker is available.
                sandbox: "off",
            });
            const runtimeConfig = {
                durable: (request.durable ?? "memory"),
                contentStore: (request.durable === "file" ? "file" : "memory"),
                llm: loopLlmConfig,
                tools: [toolSet.tools],
                toolApprover,
                ...(request.storagePath !== undefined ? { storagePath: request.storagePath } : {}),
                ...(request.principalId !== undefined ? { principalId: request.principalId } : {}),
                ...(request.maxTurns !== undefined ? { maxTurns: request.maxTurns } : {}),
                ...(request.maxTimeMs !== undefined ? { maxTimeMs: request.maxTimeMs } : {}),
                ...(request.maxContextMessages !== undefined
                    ? { maxContextMessages: request.maxContextMessages }
                    : {}),
                ...(request.systemPrompt !== undefined ? { systemPrompt: request.systemPrompt } : {}),
                ...(request.thresholds !== undefined ? { thresholds: request.thresholds } : {}),
            };
            this.boot = createCliRuntimeBoot(loopLlm, runtimeConfig, {
                ...(embedder !== undefined ? { embedder } : {}),
                ...(contractLlm !== undefined ? { contractLlm } : {}),
                ...(judgeLlm !== undefined ? { judgeLlm } : {}),
                toolApprover,
            });
            // Build (but do not start) the swarm controller against the same
            // runtime. The client starts it with `swarm:start`. Events are polled
            // and forwarded as `cluster_event` + `swarm:status` batches.
            this.swarm = createSwarmController(() => ({
                contentStore: this.boot?.contentStore(),
                syscallRuntime: this.boot?.syscallRuntime(),
                storagePath: this.boot?.storagePath(),
            }), () => loopLlm);
            this.send({ type: "configured", provider: request.provider, model: request.model });
            this.send({
                type: "agent_event",
                event: {
                    kind: "diagnostic",
                    turn: 0,
                    phase: "configuration",
                    message: `OS booted: ${request.durable ?? "memory"} / ${request.provider} / ${request.model} / ${toolSet.mcp.length} MCP`,
                },
            });
            this.pushWorld();
        }
        catch (error) {
            const err = {
                type: "error",
                scope: "configuration",
                message: `configure failed: ${error instanceof Error ? error.message : String(error)}`,
            };
            this.send(err);
        }
    }
    /** Drive a real run. Streams every AgentEvent; forwards approval + ask_user. */
    async run(request) {
        if (this.boot === undefined) {
            this.send({
                type: "error",
                scope: "configuration",
                message: "not configured — send configure first",
            });
            return;
        }
        if (this.runInProgress) {
            this.send({
                type: "error",
                scope: "run",
                message: "a run is already in progress (single-flight)",
            });
            return;
        }
        this.runInProgress = true;
        this.abortController = new AbortController();
        this.currentTurn = 0;
        this.alwaysAllow = false;
        if (request.mode !== undefined)
            this.runMode = request.mode;
        try {
            const result = await this.boot.os.run(request.instruction, {
                signal: this.abortController.signal,
                onEvent: (event) => this.onAgentEvent(event),
                onAskUser: (question, options) => this.onAskUser(question, options),
            });
            this.send({ type: "run_result", ...this.toRunResultWire(result) });
            this.pushWorld();
        }
        catch (error) {
            this.send({
                type: "error",
                scope: "run",
                message: `run failed: ${error instanceof Error ? error.message : String(error)}`,
            });
        }
        finally {
            this.runInProgress = false;
            this.abortController = undefined;
            this.pendingApproval = undefined;
            this.pendingAskUser = undefined;
        }
    }
    stop() {
        if (this.abortController !== undefined) {
            this.abortController.abort();
        }
    }
    /* ─────────────────────── swarm control ─────────────────────── */
    swarmStart() {
        if (this.swarm === undefined) {
            this.send({
                type: "error",
                scope: "configuration",
                message: "swarm unavailable — configure first",
            });
            return;
        }
        const result = this.swarm.start();
        if (!result.ok) {
            this.send({ type: "error", scope: "swarm", message: result.message ?? "swarm start failed" });
            return;
        }
        // Poll status on an interval so the client sees live lifecycle events
        // (the controller records events into an internal buffer; it does not
        // push). Stop the timer when the swarm is no longer running.
        if (this.swarmPollTimer === undefined) {
            this.swarmPollTimer = setInterval(() => {
                this.pushSwarmStatus();
                if (this.swarm !== undefined && !this.swarm.status().running) {
                    this.pushSwarmStatus(); // final flush
                    this.stopSwarmPoll();
                }
            }, 1000);
        }
        this.pushSwarmStatus();
    }
    swarmStop() {
        this.stopSwarmPoll();
        this.swarm?.stop();
        this.pushSwarmStatus();
    }
    stopSwarmPoll() {
        if (this.swarmPollTimer !== undefined) {
            clearInterval(this.swarmPollTimer);
            this.swarmPollTimer = undefined;
        }
    }
    async swarmActivate(message) {
        if (this.swarm === undefined) {
            this.send({
                type: "error",
                scope: "configuration",
                message: "swarm unavailable — configure first",
            });
            return;
        }
        const manifest = this.coerceManifest(message.manifest);
        const result = await this.swarm.activate(message.agentId, manifest);
        if (!result.ok) {
            this.send({
                type: "error",
                scope: "swarm",
                message: result.message ?? "swarm activate failed",
            });
        }
        this.pushSwarmStatus();
    }
    coerceManifest(raw) {
        if (raw === undefined || raw === null || typeof raw !== "object")
            return undefined;
        const m = raw;
        return {
            ...(m.assignedTask !== undefined ? { assignedTask: m.assignedTask } : {}),
            ...(m.systemPrompt !== undefined ? { systemPrompt: m.systemPrompt } : {}),
            ...(m.model !== undefined ? { model: m.model } : {}),
            ...(m.provider !== undefined ? { provider: m.provider } : {}),
            ...(m.startCondition !== undefined ? { startCondition: m.startCondition } : {}),
            ...(m.maxTurns !== undefined ? { maxTurns: m.maxTurns } : {}),
            ...(m.maxTimeMs !== undefined ? { maxTimeMs: m.maxTimeMs } : {}),
            ...(m.heartbeatIntervalMs !== undefined
                ? { heartbeatIntervalMs: m.heartbeatIntervalMs }
                : {}),
        };
    }
    pushSwarmStatus() {
        if (this.swarm === undefined)
            return;
        const status = this.swarm.status();
        const wire = {
            running: status.running,
            agents: [...status.agents.entries()].map(([id, a]) => ({
                id,
                status: a.status,
                heartbeat: a.heartbeat,
            })),
            events: status.events.map((e) => ({
                kind: e.kind,
                ...(e.actorId !== undefined ? { actorId: e.actorId } : {}),
                ...(e.lastHeartbeatMs !== undefined ? { lastHeartbeatMs: e.lastHeartbeatMs } : {}),
                ...(e.seq !== undefined ? { seq: e.seq } : {}),
                ...(e.summary !== undefined ? { summary: e.summary } : {}),
                timestamp: e.timestamp,
            })),
            ...(status.scheduler !== undefined
                ? {
                    scheduler: {
                        running: status.scheduler.running,
                        pendingCount: status.scheduler.pending.length,
                        startedTotal: status.scheduler.startedTotal,
                        completedTotal: status.scheduler.completedTotal,
                        consumedTurns: status.scheduler.consumedTurns,
                        saturated: status.scheduler.saturated,
                        stallTicks: status.scheduler.stallTicks,
                    },
                }
                : {}),
        };
        this.send({ type: "swarm:status", status: wire });
        // Also forward any new cluster events as individual envelopes so the client
        // can animate per-event (the status events array is the full buffer; we
        // only forward the tail the client most likely hasn't seen).
        for (const e of status.events.slice(-3)) {
            this.send({
                type: "cluster_event",
                event: {
                    kind: e.kind,
                    ...(e.actorId !== undefined ? { actorId: e.actorId } : {}),
                    ...(e.lastHeartbeatMs !== undefined ? { lastHeartbeatMs: e.lastHeartbeatMs } : {}),
                    ...(e.seq !== undefined ? { seq: e.seq } : {}),
                    ...(e.summary !== undefined ? { summary: e.summary } : {}),
                },
            });
        }
    }
    /* ─────────────────────── event forwarding ─────────────────────── */
    onAgentEvent(event) {
        if (event.kind === "turn_start")
            this.currentTurn = event.turn;
        if (event.kind === "control_verdict") {
            const wire = verdictToWire(event.verdict);
            this.send({
                type: "agent_event",
                event: { kind: "control_verdict", turn: event.turn, verdict: wire },
            });
            return;
        }
        this.send({ type: "agent_event", event: event });
    }
    onAskUser(question, options) {
        return new Promise((resolve) => {
            this.pendingAskUser = { resolve, turn: this.currentTurn };
            this.send({
                type: "agent_event",
                event: {
                    kind: "ask_user",
                    turn: this.currentTurn,
                    question,
                    ...(options !== undefined ? { options } : {}),
                },
            });
        });
    }
    resolveAskUser(message) {
        if (this.pendingAskUser === undefined)
            return;
        this.pendingAskUser.resolve(message.answer);
        this.pendingAskUser = undefined;
    }
    /* ─────────────────────── tool approval ─────────────────────── */
    requestApproval(request) {
        if (this.runMode === "execute" || this.alwaysAllow) {
            return Promise.resolve({ allowed: true });
        }
        if (this.runMode === "observe") {
            return Promise.resolve({ allowed: false, reason: "read only" });
        }
        return new Promise((resolve) => {
            this.pendingApproval = { resolve, toolCallId: request.key.originalToolCallId };
            this.send({
                type: "approval_request",
                toolCallId: request.key.originalToolCallId,
                name: request.toolName,
                arguments: request.args,
                tier: request.tier,
            });
        });
    }
    resolveApproval(message) {
        if (message.scope === "always" && message.decision === "allow") {
            this.alwaysAllow = true;
        }
        if (this.pendingApproval === undefined)
            return;
        if (message.toolCallId !== this.pendingApproval.toolCallId && message.toolCallId !== "*") {
            return;
        }
        if (message.decision === "allow") {
            this.pendingApproval.resolve({ allowed: true });
        }
        else {
            this.pendingApproval.resolve({ allowed: false, reason: "denied by operator" });
        }
        this.pendingApproval = undefined;
    }
    async pickWorkspace() {
        try {
            const path = await pickDirectory();
            this.send(path === undefined ? { type: "workspacePicked" } : { type: "workspacePicked", path });
        }
        catch (error) {
            this.send({
                type: "error",
                scope: "workspace",
                message: `pick workspace failed: ${error instanceof Error ? error.message : String(error)}`,
            });
        }
    }
    /* ─────────────────────── world snapshot ─────────────────────── */
    pushWorld() {
        if (this.boot === undefined)
            return;
        try {
            const state = this.boot.syncRuntime();
            if (state.snapshot === null)
                return;
            const wire = toWorldSnapshotWire(
            // syncRuntime returns a SnapshotData already; the coordination runtime's
            // current head snapshot is what we render. Fall back to re-deriving if
            // the handle exposes the coordination runtime.
            this.boot.coordinationRuntime().getHead());
            this.send({ type: "world", snapshot: wire });
        }
        catch {
            // world sync is telemetry; never fail a run for it
        }
    }
    /* ─────────────────────── adapter construction ─────────────────────── */
    buildLlmConfig(request, provider, model) {
        return {
            provider,
            model,
            ...(request.apiKey !== undefined && request.apiKey.length > 0
                ? { apiKey: () => request.apiKey }
                : {}),
            ...(request.baseUrl !== undefined && request.baseUrl.length > 0
                ? { baseUrl: request.baseUrl }
                : {}),
        };
    }
    /**
     * OpenAI-compatible adapters defer header construction until the first run.
     * Check a known provider's credential here instead so a successful
     * `configured` event always means the composer can actually start a run.
     */
    assertProviderCredential(request, provider) {
        const entry = getProvider(provider);
        if (entry === undefined || entry.envKeyName.length === 0)
            return;
        const supplied = request.apiKey?.trim();
        const fromEnvironment = process.env[entry.envKeyName]?.trim();
        if ((supplied?.length ?? 0) > 0 || (fromEnvironment?.length ?? 0) > 0)
            return;
        throw new Error(`${provider} requires an API key. Enter it for this browser session or set ${entry.envKeyName} before starting the website.`);
    }
    buildAuxAdapter(request, provider, model) {
        if (provider === undefined || model === undefined)
            return undefined;
        return createAdapter(this.buildLlmConfig(request, provider, model));
    }
    /* ─────────────────────── run result projection ─────────────────────── */
    toRunResultWire(result) {
        return {
            ok: result.ok,
            summary: result.summary,
            turns: result.turns,
            elapsedMs: result.elapsedMs,
            producedRefs: [...result.producedRefs].map(String),
            ...(result.terminationReason !== undefined
                ? { terminationReason: result.terminationReason }
                : {}),
            operations: {
                committed: result.operations.committed,
                rejected: result.operations.rejected,
            },
            ...(result.toolCalls !== undefined
                ? {
                    toolCalls: {
                        total: result.toolCalls.total,
                        succeeded: result.toolCalls.succeeded,
                        failed: result.toolCalls.failed,
                        unresolved: result.toolCalls.unresolved,
                    },
                }
                : { toolCalls: { total: 0, succeeded: 0, failed: 0, unresolved: 0 } }),
            ...(result.error !== undefined
                ? {
                    error: {
                        phase: result.error.phase,
                        message: result.error.message,
                        retryable: result.error.retryable,
                    },
                }
                : {}),
        };
    }
    send(message) {
        this.options.send(message);
    }
    async shutdown() {
        this.stop();
        this.stopSwarmPoll();
        this.swarm?.stop();
        if (this.boot !== undefined) {
            await this.boot.shutdown();
        }
    }
}
/** Project a runtime `ControlVerdict` (with its `TerminationAudit`) to the wire. */
export function verdictToWire(verdict) {
    const audit = verdict.audit;
    const reason = verdict.reason ?? verdict.blocker ?? verdict.question;
    return {
        kind: verdict.kind,
        ...(reason !== undefined ? { reason } : {}),
        ...(verdict.missingEvidence !== undefined ? { missingEvidence: verdict.missingEvidence } : {}),
        ...(verdict.options !== undefined ? { options: verdict.options } : {}),
        ...(audit !== undefined
            ? {
                audit: {
                    H: audit.H,
                    C: audit.C,
                    U: audit.U,
                    VOCstar: audit.VOC_star,
                    residual: audit.residual.map(String),
                    criterionEvals: audit.criterionEvals.map((e) => ({
                        id: e.id,
                        satisfied: e.satisfied,
                        weight: e.weight,
                        ...(e.rho !== undefined ? { rho: e.rho } : {}),
                        kind: e.kind === "hard" ? "hard" : "soft",
                    })),
                    decisionChain: [...audit.decisionChain],
                },
            }
            : {}),
    };
}
//# sourceMappingURL=bridge.js.map