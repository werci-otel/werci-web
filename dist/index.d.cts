import * as _opentelemetry_api from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
export { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto';
export { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto';
export { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto';

interface DeviceNetworkContext {
    networkType?: string;
    networkRtt?: number;
    networkDownlink?: number;
    deviceMemoryGb?: number;
    cpuCores?: number;
    usedJsHeapMb?: number;
    totalJsHeapMb?: number;
    screenResolution?: string;
    viewportSize?: string;
    isOnline?: boolean;
}

interface ReplayEvent {
    type: number;
    timestamp: number;
    data?: unknown;
}

/**
 * Cuts rrweb events into segments sent to POST /v1/replays.
 *
 * - A window = one continuous recording, starting with a full snapshot (Meta + FullSnapshot).
 *   `window_id` is random, `seq` counts from 0 within the window.
 * - `session_id` is attached to the window when it opens, and every segment carries a copy:
 *   a segment resent after the session changed still belongs to the old session.
 * - Segment 0 of every window must start with Meta: events before the snapshot are dropped.
 * - Near seq 2000 the manager opens a new window (backend rule: do not stop recording), with a new snapshot.
 * - A segment spans at most 30 minutes (backend rule: last_ts ≤ first_ts + 1 hour, e.g. after the device sleeps).
 */

interface ReplaySegment {
    sessionId: string;
    windowId: string;
    seq: number;
    firstTs: number;
    lastTs: number;
    events: ReplayEvent[];
}

type ReplayEventRedactor = <E extends {
    type: number;
    data?: any;
}>(event: E) => E;

/**
 * Decides the session replay mode ONCE per session, not on every page load.
 *
 * The SDK used to roll the dice on every page load: a 10-page session at a 10% rate had about a 65%
 * chance of being "picked" on at least one page, and its replay was broken between pages.
 * Now the decision is stored in localStorage by session.id, so every page and every tab of
 * the same session share one decision.
 *
 * Three modes:
 *  - continuous: recorded and sent from the session's start. Rate: `sampleRate`.
 *  - buffer: sessions not picked by `sampleRate`, only when `errorOnly` = true. Keeps the last 1-2 minutes;
 *    on an error it is sent and the session turns continuous to its end. Rate: `errorSampleRate` of these.
 *  - off: nothing recorded, at no cost to the page.
 */
type ReplayMode = 'continuous' | 'buffer' | 'off';

interface SchedulerDeps {
    now(): number;
    setTimeout(cb: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    requestIdle(cb: () => void, timeoutMs: number): unknown;
    cancelIdle(handle: unknown): void;
    isHidden(): boolean;
}

type ReplayConsoleLevel = 'log' | 'info' | 'warn' | 'error' | 'debug' | 'trace' | 'assert';
interface ReplayConsoleOptions {
    /** Record the console into the replay timeline (default: false) */
    enabled?: boolean;
    /** Console levels recorded (default: all common levels) */
    levels?: ReplayConsoleLevel[];
    /** Max serialized length of each argument (default: 2000 characters) */
    maxArgumentLength?: number;
}
interface ReplayNetworkOptions {
    /** Record network requests (fetch/XHR) into the replay timeline (default: false) */
    enabled?: boolean;
    /** Keep request bodies (default: false, as they may hold tokens or passwords) */
    recordRequestBody?: boolean;
    /** Keep response bodies (default: false, large and may hold personal data) */
    recordResponseBody?: boolean;
    /** Headers whose values are masked (default: authorization, cookie, set-cookie, x-api-key) */
    maskedHeaders?: string[];
    /** URLs not recorded (default: none) */
    ignoreUrls?: (string | RegExp)[];
    /** Only record requests matching these patterns (when set, takes precedence over ignoreUrls) */
    allowUrls?: (string | RegExp)[];
}
interface SessionReplayOptions {
    enabled?: boolean;
    sampleRate?: number;
    errorSampleRate?: number;
    errorOnly?: boolean;
    bufferDurationMs?: number;
    autoDownloadOnError?: boolean;
    maskAllInputs?: boolean;
    console?: ReplayConsoleOptions;
    network?: ReplayNetworkOptions;
    onBufferFlush?: (events: any[]) => void;
    /** A full snapshot slower than this (ms) turns replay off on the page (default: 50). */
    snapshotBudgetMs?: number;
    /** Tests only: replaces the clock, timers and requestIdleCallback. */
    schedulerDeps?: SchedulerDeps;
    /** Tests only: replaces where the sampling decision is stored (default: localStorage). */
    samplingStorage?: Pick<Storage, 'getItem' | 'setItem'> | null;
    /** Tests only: replaces Math.random in the sampling decision. */
    random?: () => number;
    /**
     * Send segments to POST /v1/replays. When not set, the replay stays in memory (capped) for export only.
     */
    upload?: {
        url: string;
        ingestKey: string;
    } | null;
    /** Cut a segment after this long (ms, default: 5000). */
    segmentIntervalMs?: number;
    /** Tests only: replaces the segment transport. */
    transport?: ReplayUploader;
    /**
     * Masks sensitive data in console, network and Meta events before they are kept or sent.
     * Default: the PII rules plus the secret rules (createReplayRedactor()).
     */
    redactEvent?: ReplayEventRedactor;
}
/** The part of ReplayTransport the manager uses. */
interface ReplayUploader {
    enqueue(segment: ReplaySegment): unknown;
    flushOnUnload(last: ReplaySegment | null): void;
}
declare class SessionReplayManager {
    private isRecording;
    private stopRecordingFn;
    private options;
    /** Continuous mode without upload: events kept in memory (capped). */
    private events;
    /** Continuous mode with upload: events cut into segments. */
    private readonly segmenter;
    private readonly transport;
    private readonly redactEvent;
    private segmentTimer;
    private unloadListenersAdded;
    /** Buffer mode: the last 2 checkouts. */
    private buffer;
    private scheduler;
    private readonly schedulerDeps;
    /** A new snapshot was requested because the buffer is full; waiting for it. */
    private capacitySnapshotRequested;
    /** Why replay was turned off for good on this page (page too heavy, key rejected...): it does not come back. */
    private disabledReason;
    /** When rrweb emitted Meta, i.e. when a full snapshot started (null: no snapshot in progress). */
    private snapshotStartedAt;
    /** rrweb is due to stop on the next tick: ignore every event until then. */
    private haltScheduled;
    /** The app called stopReplay(): a new session does not turn it back on. */
    private stoppedByUser;
    private readonly sampling;
    /** The current session's mode, decided once per session. */
    private mode;
    private sessionId;
    constructor(options?: SessionReplayOptions);
    /** Current mode: continuous (recording), buffer (kept to send on an error) or off. */
    getMode(): ReplayMode;
    /**
     * Build the rrweb plugins from the config.
     * Each plugin is wrapped in its own safeExecute: if one fails,
     * the DOM recording itself carries on.
     */
    private buildPlugins;
    /**
     * Start recording the user's session with rrweb.
     * @param sessionId the current session: the recording mode is decided once per session.
     *   When omitted, keeps the known session (used when startReplay() is called again).
     */
    start(sessionId?: string | null): void;
    /**
     * Recreate the snapshot scheduler for the current mode.
     * buffer: a new snapshot every bufferDurationMs, so the buffer can always be played back.
     * continuous: no periodic snapshots, only on request (a new session).
     */
    private restartScheduler;
    /**
     * Start continuous recording: open a new window for the current session.
     * Without a valid session id nothing can be sent (session_id is the only link to the session).
     */
    private beginContinuous;
    /** Cut segments periodically, only in continuous mode with upload. */
    private restartSegmentTimer;
    /** Add an event to the pending segment; cut it when it is large or long enough. */
    private addToSegment;
    /** Cut the pending events into a segment and send it. Nothing pending, nothing sent. */
    private flushSegment;
    /** Tab hidden: send what is pending now. Page closing: send the rest with a beacon. */
    private addUnloadListeners;
    /**
     * The session changed in the open tab: old events belong to the previous session and must not mix into the new one.
     * Clear what is kept, decide the new session's mode, then take a new full snapshot when idle.
     */
    handleSessionChange(newSessionId: string | null): void;
    /** A full snapshot took too long: turn replay off so the page never stutters again. */
    private disableForHeavyPage;
    /**
     * Turn replay off in the middle of an rrweb snapshot (called from emit).
     * Drop what is kept at once and send nothing more (a too-heavy snapshot is not worth sending), but stop
     * rrweb on the next tick: stopped inside the first snapshot, rrweb attaches its DOM observer AFTER the stop
     * function ran, and that observer is never removed.
     */
    private disableSoon;
    /**
     * Time a full snapshot: rrweb emits Meta, reads the DOM, then emits FullSnapshot, in one go.
     * Applies to every snapshot: the first (even when rrweb waits for the page to load) and later ones.
     * Returns false when the snapshot went over budget and replay was just turned off.
     */
    private checkSnapshotBudget;
    /** Turn replay off for good on this page: a new session does not turn it back on. */
    private disable;
    /**
     * Handle a new event
     */
    private handleNewEvent;
    /**
     * Send the replay when the app hits an error (error-triggered capture)
     */
    triggerErrorCapture(errorContext?: {
        message?: string;
        traceId?: string;
        type?: string;
    }): any[];
    /**
     * Every replay event, oldest first. When not empty it always starts with
     * Meta + FullSnapshot (a full snapshot), so it can be played back.
     */
    getReplayEvents(): any[];
    /**
     * Export the session replay as a JSON file and download it (to test without a backend)
     */
    downloadReplay(filename?: string): void;
    /**
     * Export the session replay as a JSON string
     */
    exportReplay(): {
        events: any[];
        json: string;
        totalEvents: number;
        sizeBytes: number;
    };
    /**
     * Stop recording
     */
    stop(): void;
    /** Stop recording on the SDK's own decision (session not sampled, page too heavy). */
    private halt;
}

/**
 * Options for initializing the Werci SDK
 */
interface WerciConfig {
    /**
     * The project's ingest key (publishable API key, e.g. 'werci_pub_...')
     */
    apiKey?: string;
    /**
     * OTLP transport: 'proto' (default, binary Protobuf for the Werci backend) or 'http' (JSON)
     */
    protocol?: 'proto' | 'http';
    /**
     * Your app's name (default: 'werci-web-app')
     */
    serviceName?: string;
    /**
     * Your app's version (default: '1.0.0')
     */
    serviceVersion?: string;
    /**
     * Deployment environment: production, staging, debug (default: 'production')
     */
    environment?: string;
    /**
     * Sampling rate, from 0.0 to 1.0 (default: 1.0, i.e. 100%)
     */
    sampleRate?: number;
    /**
     * Batch export interval in milliseconds (default: 2000ms)
     */
    batchDelayMillis?: number;
    /**
     * Mask personal data such as emails and phone numbers (default: true)
     */
    redactPii?: boolean;
    /**
     * Custom masking rules: an array of [RegExp, replacement] pairs
     */
    customRedactRules?: Array<[RegExp, string]>;
    /**
     * Custom headers sent with exported logs and traces (e.g. { 'x-tenant-id': '...' })
     */
    headers?: Record<string, string>;
    /**
     * URLs to ignore: no traces or logs are recorded for them
     */
    ignoreUrls?: (string | RegExp)[];
    /**
     * Turn each group of collection features on or off
     */
    enableErrors?: boolean;
    enableUserAction?: boolean;
    enableNavigation?: boolean;
    enableFetch?: boolean;
    enableXhr?: boolean;
    enableWebVitals?: boolean;
    enableResourceTiming?: boolean;
    enableLongTasks?: boolean;
    enableConsole?: boolean;
    /**
     * Session replay (rrweb)
     */
    enableSessionReplay?: boolean;
    /**
     * Share of sessions recorded and sent in full from the start (0.0 to 1.0, default: 1.0 = every session).
     * Decided once per session and shared by all its pages and tabs.
     */
    replaySampleRate?: number;
    /**
     * Of the sessions not sampled by replaySampleRate, the share that keeps a buffer to send on an error
     * (0.0 to 1.0, default: 1.0). Only applies when replayErrorOnly = true.
     */
    errorReplaySampleRate?: number;
    /**
     * true (default): sessions not sampled by replaySampleRate still keep a buffer; on an error the buffer is sent
     * and the session is recorded to its end.
     * false: sessions not sampled by replaySampleRate record nothing.
     */
    replayErrorOnly?: boolean;
    replayBufferDurationMs?: number;
    replayAutoDownloadOnError?: boolean;
    replayMaskAllInputs?: boolean;
    /**
     * rrweb plugin that records the console into the replay timeline (default: off)
     * Unlike enableConsole, which sends logs through the OTel pipeline,
     * replayConsolePlugin embeds them in the replay itself, next to the user's actions.
     */
    replayConsolePlugin?: boolean;
    replayConsoleLevels?: ReplayConsoleLevel[];
    replayConsoleMaxArgLength?: number;
    /**
     * rrweb plugin that records network requests (fetch + XHR) into the replay timeline (default: off)
     * Header values are masked; bodies are NOT recorded by default.
     */
    replayNetworkPlugin?: boolean;
    replayNetworkRecordRequestBody?: boolean;
    replayNetworkRecordResponseBody?: boolean;
    replayNetworkMaskedHeaders?: string[];
    replayNetworkIgnoreUrls?: (string | RegExp)[];
    replayNetworkAllowUrls?: (string | RegExp)[];
    /**
     * Print the SDK's debug logs in the browser console (default: false)
     */
    debug?: boolean;
}
/**
 * User context
 */
interface UserContext {
    id?: string;
    email?: string;
    username?: string;
    role?: string;
    [key: string]: any;
}
/**
 * A breadcrumb: one step of the user's actions
 */
interface Breadcrumb {
    category: string;
    message: string;
    data?: Record<string, any>;
    level?: 'debug' | 'info' | 'warn' | 'error';
    timestamp?: number;
}

declare function setDebugMode(enabled: boolean): void;

/**
 * OpenTelemetry Semantic Conventions (v1.45+)
 * Event names and attribute names,
 * following the OpenTelemetry semantic conventions.
 */
/**
 * Fatal crash of the app.
 * Standard: OpenTelemetry EVENT_APP_CRASH ('app.crash')
 * @see https://github.com/open-telemetry/semantic-conventions/blob/main/docs/events/app-events.md
 */
declare const EVENT_APP_CRASH = "app.crash";
/**
 * An exception or error in the app.
 * Standard: OpenTelemetry EVENT_EXCEPTION ('exception')
 */
declare const EVENT_EXCEPTION = "exception";
/**
 * A Web Vitals measurement (LCP, INP, CLS, FCP, TTFB).
 * Standard: OpenTelemetry EVENT_BROWSER_WEB_VITAL ('browser.web_vital')
 */
declare const EVENT_BROWSER_WEB_VITAL = "browser.web_vital";
/**
 * A user's click.
 * Standard: OpenTelemetry CLICK_EVENT_NAME ('browser.user_action.click')
 */
declare const EVENT_BROWSER_USER_ACTION_CLICK = "browser.user_action.click";
/**
 * A breadcrumb (one step of the user's actions).
 * Standard: OpenTelemetry Browser User Action ('browser.user_action.breadcrumb')
 */
declare const EVENT_BROWSER_USER_ACTION_BREADCRUMB = "browser.user_action.breadcrumb";
/**
 * A page navigation or route change.
 * Standard: OpenTelemetry BROWSER_NAVIGATION_EVENT_NAME ('browser.navigation')
 */
declare const EVENT_BROWSER_NAVIGATION = "browser.navigation";
/**
 * Load timing of a resource (images, scripts, fonts, CSS).
 * Standard: OpenTelemetry RESOURCE_TIMING_EVENT_NAME ('browser.resource_timing')
 */
declare const EVENT_BROWSER_RESOURCE_TIMING = "browser.resource_timing";
/**
 * A browser console log (console.warn, console.error).
 * Standard: OpenTelemetry CONSOLE_LOG_EVENT_NAME ('browser.console')
 */
declare const EVENT_BROWSER_CONSOLE = "browser.console";
/**
 * A long task blocking the main thread (>50ms).
 * Standard: OpenTelemetry Long Task ('browser.long_task')
 */
declare const EVENT_BROWSER_LONG_TASK = "browser.long_task";
/**
 * UI jank (dropped frames).
 * Standard: OpenTelemetry EVENT_APP_JANK ('app.jank')
 */
declare const EVENT_APP_JANK = "app.jank";
/** Unique crash ID (for deduplication) */
declare const ATTR_APP_CRASH_ID = "app.crash.id";
/** Exception type (TypeError, ReferenceError, SIGSEGV...) */
declare const ATTR_EXCEPTION_TYPE = "exception.type";
/** Exception message */
declare const ATTR_EXCEPTION_MESSAGE = "exception.message";
/** Exception stack trace */
declare const ATTR_EXCEPTION_STACKTRACE = "exception.stacktrace";
/** Whether the exception escaped and ended the execution */
declare const ATTR_EXCEPTION_ESCAPED = "exception.escaped";
/** Session ID */
declare const ATTR_SESSION_ID = "session.id";
/** User ID */
declare const ATTR_USER_ID = "user.id";
/** User email */
declare const ATTR_USER_EMAIL = "user.email";
/** Operating system name ('Web', 'Android', 'iOS', 'Windows', 'MacOS'...) */
declare const ATTR_OS_NAME = "os.name";
/** Service (app) name */
declare const ATTR_SERVICE_NAME = "service.name";
/** Service (app) version */
declare const ATTR_SERVICE_VERSION = "service.version";
/** Deployment environment (production, staging, development) */
declare const ATTR_DEPLOYMENT_ENVIRONMENT = "deployment.environment.name";
/** Full URL */
declare const ATTR_URL_FULL = "url.full";
/** URL path */
declare const ATTR_URL_PATH = "url.path";
declare const ATTR_BROWSER_WEB_VITAL_NAME = "browser.web_vital.name";
declare const ATTR_BROWSER_WEB_VITAL_VALUE = "browser.web_vital.value";
declare const ATTR_BROWSER_WEB_VITAL_RATING = "browser.web_vital.rating";
declare const ATTR_BROWSER_WEB_VITAL_DELTA = "browser.web_vital.delta";
declare const ATTR_BROWSER_WEB_VITAL_ID = "browser.web_vital.id";
declare const ATTR_BROWSER_WEB_VITAL_NAVIGATION_TYPE = "browser.web_vital.navigation_type";

/**
 * Facade Singleton API cho Werci Web SDK
 */
declare const Werci: {
    /**
     * OTLP Protobuf trace exporter for the Werci backend (/v1/traces)
     */
    OTLPTraceExporter: typeof OTLPTraceExporter;
    /**
     * OTLP Protobuf log exporter for the Werci backend (/v1/logs)
     */
    OTLPLogExporter: typeof OTLPLogExporter;
    /**
     * OTLP Protobuf metric exporter for the Werci backend (/v1/metrics)
     */
    OTLPMetricExporter: typeof OTLPMetricExporter;
    /**
     * Get the OpenTelemetry Meter to create custom instruments
     */
    getMeter: (name?: string) => _opentelemetry_api.Meter | null;
    /**
     * Turn debug logging to the console on or off
     */
    setDebugMode: (enabled: boolean) => void;
    /**
     * Initialize the Werci Web SDK
     */
    init: (config: WerciConfig) => Promise<boolean>;
    /**
     * Set the signed-in user
     */
    setUser: (user: UserContext) => void;
    /**
     * Clear the user on sign-out
     */
    clearUser: () => void;
    /**
     * Report a handled error
     */
    captureException: (error: Error | string, extraAttributes?: Record<string, any>) => void;
    /**
     * Report a fatal crash: creates an error span sent to /v1/traces and flushes at once
     */
    captureCrash: (error: Error | string, attributes?: Record<string, any>) => Promise<{
        traceId: string;
        spanId: string;
    }>;
    /**
     * Add a breadcrumb (one step of the user's actions)
     */
    addBreadcrumb: (breadcrumb: Breadcrumb) => void;
    /**
     * Run a function inside a span, to time it
     */
    trace: <T>(name: string, fn: (span: any) => Promise<T> | T, attributes?: Record<string, any>) => Promise<T>;
    /**
     * Start a standalone span
     */
    startSpan: (name: string, attributes?: Record<string, any>) => _opentelemetry_api.Span;
    /**
     * Get the current trace ID and span ID
     */
    getTraceContext: () => {
        traceId?: string;
        spanId?: string;
    };
    /**
     * Set a W3C Baggage entry (propagated to the backend)
     */
    setBaggage: (key: string, value: string) => void;
    /**
     * Get a W3C Baggage entry
     */
    getBaggage: (key: string) => string | undefined;
    /**
     * Record a metric value (sent to /v1/metrics)
     */
    recordMetric: (name: string, value: number, unit?: string, attributes?: Record<string, any>) => void;
    /**
     * Increment a counter metric (sent to /v1/metrics)
     */
    incrementCounter: (name: string, delta?: number, attributes?: Record<string, any>) => void;
    /**
     * Measure JS heap memory and device data, sent to /v1/metrics
     */
    recordMemoryMetrics: () => {
        usedJSHeapSize?: number;
        totalJSHeapSize?: number;
        jsHeapSizeLimit?: number;
        usedHeapMb?: number;
        totalHeapMb?: number;
        percentUsed?: number;
    };
    /**
     * Measure CPU blocking time, sent to /v1/metrics
     */
    recordCpuMetrics: (blockingDurationMs?: number) => void;
    /**
     * Measure requests per second (throughput), sent to /v1/metrics
     */
    recordRequestRate: (requestsCount: number, durationSeconds: number, attributes?: Record<string, any>) => number;
    /**
     * Measure the HTTP 5xx error rate, sent to /v1/metrics
     */
    recordErrorRate: (errorCount: number, totalCount: number, attributes?: Record<string, any>) => number;
    /**
     * Measure page load timing (Navigation Timing and TTFB), sent to /v1/metrics
     */
    recordPageLoadMetrics: () => Record<string, number>;
    /**
     * Get network, memory and CPU information
     */
    getDeviceContext: () => DeviceNetworkContext;
    /**
     * Export the session replay as a JSON file and download it
     */
    downloadReplay: (filename?: string) => void;
    /**
     * Export the session replay as a JSON string with its metadata
     */
    exportReplay: () => {
        events: any[];
        json: string;
        totalEvents: number;
        sizeBytes: number;
    };
    /**
     * Get the raw rrweb events in the buffer
     */
    getReplayEvents: () => any[];
    /**
     * Start recording the replay manually
     */
    startReplay: () => void;
    /**
     * Stop recording the replay
     */
    stopReplay: () => void;
    /**
     * Get the number of records in the offline buffer
     */
    getOfflineQueueLength: () => number;
    /**
     * Send everything queued in the buffer now
     */
    flush: () => Promise<void>;
    /**
     * Shut down the SDK
     */
    shutdown: () => Promise<void>;
};
declare const init: (config: WerciConfig) => Promise<boolean>;
declare const setUser: (user: UserContext) => void;
declare const clearUser: () => void;
declare const captureException: (error: Error | string, extraAttributes?: Record<string, any>) => void;
declare const captureCrash: (error: Error | string, attributes?: Record<string, any>) => Promise<{
    traceId: string;
    spanId: string;
}>;
declare const addBreadcrumb: (breadcrumb: Breadcrumb) => void;
declare const trace: <T>(name: string, fn: (span: any) => Promise<T> | T, attributes?: Record<string, any>) => Promise<T>;
declare const startSpan: (name: string, attributes?: Record<string, any>) => _opentelemetry_api.Span;
declare const getTraceContext: () => {
    traceId?: string;
    spanId?: string;
};
declare const setBaggage: (key: string, value: string) => void;
declare const getBaggage: (key: string) => string | undefined;
declare const recordMetric: (name: string, value: number, unit?: string, attributes?: Record<string, any>) => void;
declare const incrementCounter: (name: string, delta?: number, attributes?: Record<string, any>) => void;
declare const recordMemoryMetrics: () => {
    usedJSHeapSize?: number;
    totalJSHeapSize?: number;
    jsHeapSizeLimit?: number;
    usedHeapMb?: number;
    totalHeapMb?: number;
    percentUsed?: number;
};
declare const recordCpuMetrics: (blockingDurationMs?: number) => void;
declare const recordRequestRate: (requestsCount: number, durationSeconds: number, attributes?: Record<string, any>) => number;
declare const recordErrorRate: (errorCount: number, totalCount: number, attributes?: Record<string, any>) => number;
declare const recordPageLoadMetrics: () => Record<string, number>;
declare const getMeter: (name?: string) => _opentelemetry_api.Meter | null;
declare const getDeviceContext: () => DeviceNetworkContext;
declare const getOfflineQueueLength: () => number;
declare const downloadReplay: (filename?: string) => void;
declare const exportReplay: () => {
    events: any[];
    json: string;
    totalEvents: number;
    sizeBytes: number;
};
declare const getReplayEvents: () => any[];
declare const startReplay: () => void;
declare const stopReplay: () => void;
declare const flush: () => Promise<void>;
declare const shutdown: () => Promise<void>;
declare const setDebugModeExport: (enabled: boolean) => void;

export { ATTR_APP_CRASH_ID, ATTR_BROWSER_WEB_VITAL_DELTA, ATTR_BROWSER_WEB_VITAL_ID, ATTR_BROWSER_WEB_VITAL_NAME, ATTR_BROWSER_WEB_VITAL_NAVIGATION_TYPE, ATTR_BROWSER_WEB_VITAL_RATING, ATTR_BROWSER_WEB_VITAL_VALUE, ATTR_DEPLOYMENT_ENVIRONMENT, ATTR_EXCEPTION_ESCAPED, ATTR_EXCEPTION_MESSAGE, ATTR_EXCEPTION_STACKTRACE, ATTR_EXCEPTION_TYPE, ATTR_OS_NAME, ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION, ATTR_SESSION_ID, ATTR_URL_FULL, ATTR_URL_PATH, ATTR_USER_EMAIL, ATTR_USER_ID, type Breadcrumb, EVENT_APP_CRASH, EVENT_APP_JANK, EVENT_BROWSER_CONSOLE, EVENT_BROWSER_LONG_TASK, EVENT_BROWSER_NAVIGATION, EVENT_BROWSER_RESOURCE_TIMING, EVENT_BROWSER_USER_ACTION_BREADCRUMB, EVENT_BROWSER_USER_ACTION_CLICK, EVENT_BROWSER_WEB_VITAL, EVENT_EXCEPTION, type ReplayConsoleLevel, type ReplayConsoleOptions, type ReplayNetworkOptions, SessionReplayManager, type SessionReplayOptions, type UserContext, Werci, type WerciConfig, addBreadcrumb, captureCrash, captureException, clearUser, Werci as default, downloadReplay, exportReplay, flush, getBaggage, getDeviceContext, getMeter, getOfflineQueueLength, getReplayEvents, getTraceContext, incrementCounter, init, recordCpuMetrics, recordErrorRate, recordMemoryMetrics, recordMetric, recordPageLoadMetrics, recordRequestRate, setBaggage, setDebugMode, setDebugModeExport, setUser, shutdown, startReplay, startSpan, stopReplay, trace };
