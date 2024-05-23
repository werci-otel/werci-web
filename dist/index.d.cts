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
 * Cắt event rrweb thành segment để gửi lên POST /v1/replays.
 *
 * - Một window = một đoạn ghi liên tục, bắt đầu bằng ảnh chụp toàn trang (Meta + FullSnapshot).
 *   `window_id` sinh ngẫu nhiên, `seq` đếm từ 0 trong window.
 * - `session_id` được gắn vào window ngay lúc mở, và mỗi segment mang theo bản sao của nó:
 *   segment gửi lại sau khi session đã đổi vẫn thuộc đúng session cũ.
 * - Segment 0 của mỗi window phải bắt đầu bằng Meta: event tới trước ảnh chụp bị bỏ.
 * - seq gần 2000 thì manager mở window mới (BE: không dừng ghi), kèm ảnh chụp mới.
 * - Một segment không kéo dài quá 30 phút (BE: last_ts ≤ first_ts + 1 giờ, ví dụ khi máy ngủ).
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
 * Quyết định chế độ session replay MỘT LẦN cho mỗi session, không phải mỗi lần tải trang.
 *
 * Trước đây SDK tung xúc xắc mỗi lần tải trang: một phiên 10 trang với tỷ lệ 10% có khoảng 65%
 * khả năng "trúng" ở ít nhất một trang, và replay của phiên bị đứt đoạn giữa các trang.
 * Giờ quyết định được lưu trong localStorage theo session.id, nên mọi trang và mọi tab của
 * cùng một session dùng chung một quyết định.
 *
 * Ba chế độ:
 *  - continuous: ghi và gửi từ đầu phiên. Tỷ lệ `sampleRate`.
 *  - buffer: phiên không trúng `sampleRate`, chỉ khi `errorOnly` = true. Giữ 1-2 phút gần nhất,
 *    có lỗi thì gửi và nâng lên continuous đến hết phiên. Tỷ lệ `errorSampleRate` của phần này.
 *  - off: không ghi gì. Không tốn chi phí nào cho trang.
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
    /** Bật plugin ghi console vào timeline replay (mặc định: false) */
    enabled?: boolean;
    /** Các mức log được ghi (mặc định: tất cả các mức phổ biến) */
    levels?: ReplayConsoleLevel[];
    /** Giới hạn độ dài chuỗi serialized của mỗi đối số (mặc định: 2000 ký tự) */
    maxArgumentLength?: number;
}
interface ReplayNetworkOptions {
    /** Bật plugin ghi network (fetch/XHR) vào timeline replay (mặc định: false) */
    enabled?: boolean;
    /** Giữ lại request body (mặc định: false — tránh lộ token/mật khẩu) */
    recordRequestBody?: boolean;
    /** Giữ lại response body (mặc định: false — payload lớn, có thể chứa PII) */
    recordResponseBody?: boolean;
    /** Header bị che giá trị khi ghi lại (mặc định: authorization, cookie, set-cookie, x-api-key) */
    maskedHeaders?: string[];
    /** URL không ghi lại (mặc định: rỗng) */
    ignoreUrls?: (string | RegExp)[];
    /** Chỉ ghi các request khớp pattern này (nếu khai báo, ưu tiên hơn ignoreUrls) */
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
    /** Một lần chụp toàn trang lâu hơn mức này (ms) thì tắt replay trên trang (mặc định: 50). */
    snapshotBudgetMs?: number;
    /** Chỉ dùng cho test: thay đồng hồ, timer và requestIdleCallback. */
    schedulerDeps?: SchedulerDeps;
    /** Chỉ dùng cho test: thay nơi lưu quyết định lấy mẫu (mặc định localStorage). */
    samplingStorage?: Pick<Storage, 'getItem' | 'setItem'> | null;
    /** Chỉ dùng cho test: thay Math.random khi quyết định lấy mẫu. */
    random?: () => number;
    /**
     * Gửi segment lên POST /v1/replays. Không khai báo: replay chỉ giữ trong RAM (có trần) để xuất file.
     */
    upload?: {
        url: string;
        ingestKey: string;
    } | null;
    /** Cắt segment sau mỗi khoảng này (ms, mặc định: 5000). */
    segmentIntervalMs?: number;
    /** Chỉ dùng cho test: thay transport gửi segment. */
    transport?: ReplayUploader;
    /**
     * Che dữ liệu nhạy cảm trong event console/network/Meta trước khi lưu hay gửi.
     * Mặc định: luật PII + luật bí mật (createReplayRedactor()).
     */
    redactEvent?: ReplayEventRedactor;
}
/** Phần của ReplayTransport mà manager dùng. */
interface ReplayUploader {
    enqueue(segment: ReplaySegment): unknown;
    flushOnUnload(last: ReplaySegment | null): void;
}
declare class SessionReplayManager {
    private isRecording;
    private stopRecordingFn;
    private options;
    /** Chế độ continuous khi không có upload: event giữ trong RAM (có trần). */
    private events;
    /** Chế độ continuous có upload: cắt event thành segment. */
    private readonly segmenter;
    private readonly transport;
    private readonly redactEvent;
    private segmentTimer;
    private unloadListenersAdded;
    /** Chế độ buffer: 2 checkout gần nhất. */
    private buffer;
    private scheduler;
    private readonly schedulerDeps;
    /** Đã xin chụp ảnh mới vì bộ đệm đầy, chờ ảnh đó tới. */
    private capacitySnapshotRequested;
    /** Lý do replay bị tắt hẳn trên trang này (trang quá nặng, key bị từ chối...): không bật lại. */
    private disabledReason;
    /** Lúc rrweb phát Meta, tức lúc bắt đầu chụp toàn trang (null: không có lần chụp nào đang dở). */
    private snapshotStartedAt;
    /** Đã hẹn dừng rrweb ở tick sau: bỏ qua mọi event tới trong lúc chờ. */
    private haltScheduled;
    /** Người dùng gọi stopReplay(): session đổi cũng không tự bật lại. */
    private stoppedByUser;
    private readonly sampling;
    /** Chế độ của session hiện tại, quyết định một lần cho mỗi session. */
    private mode;
    private sessionId;
    constructor(options?: SessionReplayOptions);
    /** Chế độ hiện tại: continuous (ghi liên tục), buffer (giữ để gửi khi lỗi) hoặc off. */
    getMode(): ReplayMode;
    /**
     * Tạo danh sách plugin rrweb theo cấu hình.
     * Mỗi plugin được bọc trong safeExecute riêng: nếu một plugin lỗi thì
     * việc ghi hình DOM cơ bản vẫn tiếp tục.
     */
    private buildPlugins;
    /**
     * Bắt đầu ghi hình phiên người dùng bằng rrweb.
     * @param sessionId session hiện tại: chế độ ghi được quyết định một lần cho mỗi session.
     *   Bỏ trống: giữ session đã biết (dùng khi gọi lại startReplay()).
     */
    start(sessionId?: string | null): void;
    /**
     * Tạo lại bộ lên lịch chụp theo chế độ hiện tại.
     * buffer: chụp lại mỗi bufferDurationMs để bộ đệm luôn phát lại được.
     * continuous: không chụp định kỳ, chỉ chụp khi được yêu cầu (session đổi).
     */
    private restartScheduler;
    /**
     * Bắt đầu ghi liên tục: mở window mới cho session hiện tại.
     * Không có session id hợp lệ thì không gửi được (session_id là liên kết duy nhất với phiên).
     */
    private beginContinuous;
    /** Cắt segment định kỳ, chỉ ở chế độ continuous có upload. */
    private restartSegmentTimer;
    /** Thêm event vào segment đang chờ, cắt khi segment đủ lớn hoặc kéo dài quá lâu. */
    private addToSegment;
    /** Cắt phần đang chờ thành segment và gửi. Không có gì thì không gửi. */
    private flushSegment;
    /** Tab bị ẩn: gửi ngay phần đang chờ. Trang đóng: gửi phần còn lại bằng beacon. */
    private addUnloadListeners;
    /**
     * Session đổi ngay trong tab đang mở: event cũ thuộc session trước, không được lẫn sang session mới.
     * Xoá dữ liệu đang giữ, quyết định chế độ cho session mới, rồi chụp toàn trang mới lúc rảnh.
     */
    handleSessionChange(newSessionId: string | null): void;
    /** Một lần chụp toàn trang quá lâu: tắt replay để không làm trang khựng thêm lần nào nữa. */
    private disableForHeavyPage;
    /**
     * Tắt replay khi đang ở giữa một lần chụp của rrweb (gọi từ emit).
     * Bỏ ngay dữ liệu đang giữ và không gửi gì nữa (ảnh chụp quá nặng không đáng gửi), nhưng dừng
     * rrweb ở tick sau: nếu dừng ngay trong lần chụp đầu, rrweb gắn bộ theo dõi DOM SAU khi hàm
     * dừng đã chạy, và bộ theo dõi đó không bao giờ được gỡ.
     */
    private disableSoon;
    /**
     * Đo thời gian chụp toàn trang: rrweb phát Meta, chụp DOM, rồi phát FullSnapshot, liền một mạch.
     * Áp dụng cho mọi lần chụp: lần đầu (kể cả khi rrweb chờ trang tải xong mới chụp) và chụp lại.
     * Trả về false khi lần chụp vượt ngân sách và replay vừa bị tắt.
     */
    private checkSnapshotBudget;
    /** Tắt hẳn replay trên trang này: session đổi cũng không bật lại. */
    private disable;
    /**
     * Xử lý event mới sinh ra
     */
    private handleNewEvent;
    /**
     * Kích hoạt lưu dữ liệu khi ứng dụng phát sinh lỗi (Error-Triggered Capture)
     */
    triggerErrorCapture(errorContext?: {
        message?: string;
        traceId?: string;
        type?: string;
    }): any[];
    /**
     * Lấy toàn bộ danh sách sự kiện replay, cũ trước. Nếu không rỗng thì luôn bắt đầu bằng
     * Meta + FullSnapshot (ảnh chụp toàn trang), nên phát lại được.
     */
    getReplayEvents(): any[];
    /**
     * Xuất session replay ra file JSON và tự động tải về máy tính (Test trực tiếp không cần BE)
     */
    downloadReplay(filename?: string): void;
    /**
     * Xuất chuỗi JSON của session replay
     */
    exportReplay(): {
        events: any[];
        json: string;
        totalEvents: number;
        sizeBytes: number;
    };
    /**
     * Dừng ghi hình
     */
    stop(): void;
    /** Dừng ghi do SDK tự quyết định (session không được lấy mẫu, trang quá nặng). */
    private halt;
}

/**
 * Các tùy chọn cấu hình khi khởi tạo Werci SDK
 */
interface WerciConfig {
    /**
     * Khóa định danh ứng dụng hoặc token xác thực (Publishable API Key, ví dụ: 'vecta_pub_...')
     */
    apiKey?: string;
    /**
     * Giao thức truyền tải OTLP: 'proto' (mặc định - binary Protobuf cho Werci BE) hoặc 'http' (JSON)
     */
    protocol?: 'proto' | 'http';
    /**
     * Tên định danh ứng dụng (mặc định: 'werci-web-app')
     */
    serviceName?: string;
    /**
     * Phiên bản ứng dụng (mặc định: '1.0.0')
     */
    serviceVersion?: string;
    /**
     * Môi trường triển khai (production, staging, development)
     */
    environment?: string;
    /**
     * Tỷ lệ lấy mẫu (từ 0.0 đến 1.0, mặc định: 1.0 là 100%)
     */
    sampleRate?: number;
    /**
     * Chu kỳ gom mẻ gửi dữ liệu tính bằng mili-giây (mặc định: 2000ms)
     */
    batchDelayMillis?: number;
    /**
     * Bật/tắt tự động che dữ liệu nhạy cảm PII như Email, Số điện thoại (mặc định: true)
     */
    redactPii?: boolean;
    /**
     * Quy tắc che dữ liệu tùy chỉnh: mảng các cặp [Regex, ThayThế]
     */
    customRedactRules?: Array<[RegExp, string]>;
    /**
     * Header tùy chỉnh gửi kèm khi export log/trace (ví dụ: { 'x-tenant-id': '...' })
     */
    headers?: Record<string, string>;
    /**
     * Danh sách URL cần bỏ qua, không ghi nhận trace/log
     */
    ignoreUrls?: (string | RegExp)[];
    /**
     * Cờ bật/tắt từng nhóm tính năng thu thập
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
     * Cấu hình Session Replay (sử dụng rrweb)
     */
    enableSessionReplay?: boolean;
    /**
     * Tỷ lệ phiên được ghi và gửi đầy đủ từ đầu phiên (0.0 đến 1.0, mặc định: 1.0 = mọi phiên).
     * Quyết định một lần cho mỗi session, dùng chung cho mọi trang và mọi tab của session đó.
     */
    replaySampleRate?: number;
    /**
     * Phiên không trúng replaySampleRate: tỷ lệ được giữ buffer để gửi khi có lỗi
     * (0.0 đến 1.0, mặc định: 1.0). Chỉ có tác dụng khi replayErrorOnly = true.
     */
    errorReplaySampleRate?: number;
    /**
     * true (mặc định): phiên không trúng replaySampleRate vẫn giữ buffer; có lỗi thì gửi buffer
     * rồi ghi tiếp đến hết phiên.
     * false: phiên không trúng replaySampleRate không ghi gì.
     */
    replayErrorOnly?: boolean;
    replayBufferDurationMs?: number;
    replayAutoDownloadOnError?: boolean;
    replayMaskAllInputs?: boolean;
    /**
     * Plugin rrweb ghi console vào timeline replay (mặc định: tắt)
     * Khác với enableConsole: enableConsole đẩy log lên pipeline OTel,
     * replayConsolePlugin nhúng log vào chính timeline DOM để xem cạnh thao tác user.
     */
    replayConsolePlugin?: boolean;
    replayConsoleLevels?: ReplayConsoleLevel[];
    replayConsoleMaxArgLength?: number;
    /**
     * Plugin rrweb ghi network (fetch + XHR) vào timeline replay (mặc định: tắt)
     * Lưu ý: header sẽ được che giá trị, body mặc định KHÔNG ghi.
     */
    replayNetworkPlugin?: boolean;
    replayNetworkRecordRequestBody?: boolean;
    replayNetworkRecordResponseBody?: boolean;
    replayNetworkMaskedHeaders?: string[];
    replayNetworkIgnoreUrls?: (string | RegExp)[];
    replayNetworkAllowUrls?: (string | RegExp)[];
    /**
     * Chế độ debug in thêm thông tin ra console trình duyệt (mặc định: false)
     */
    debug?: boolean;
}
/**
 * Ngữ cảnh người dùng
 */
interface UserContext {
    id?: string;
    email?: string;
    username?: string;
    role?: string;
    [key: string]: any;
}
/**
 * Bản ghi breadcrumb vết hành vi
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
 * Tập hợp các hằng số Tên Sự Kiện (Event Names) và Thuộc Tính (Attributes)
 * tuân thủ tuyệt đối theo chuẩn quốc tế OpenTelemetry.
 */
/**
 * Sự cố sập ứng dụng (Fatal Crash).
 * Chuẩn: OpenTelemetry EVENT_APP_CRASH ('app.crash')
 * @see https://github.com/open-telemetry/semantic-conventions/blob/main/docs/events/app-events.md
 */
declare const EVENT_APP_CRASH = "app.crash";
/**
 * Ngoại lệ / Lỗi phát sinh trong ứng dụng.
 * Chuẩn: OpenTelemetry EVENT_EXCEPTION ('exception')
 */
declare const EVENT_EXCEPTION = "exception";
/**
 * Đo lường hiệu năng trải nghiệm người dùng Web Vitals (LCP, INP, CLS, FCP, TTFB).
 * Chuẩn: OpenTelemetry EVENT_BROWSER_WEB_VITAL ('browser.web_vital')
 */
declare const EVENT_BROWSER_WEB_VITAL = "browser.web_vital";
/**
 * Tương tác click chuột của người dùng.
 * Chuẩn: OpenTelemetry CLICK_EVENT_NAME ('browser.user_action.click')
 */
declare const EVENT_BROWSER_USER_ACTION_CLICK = "browser.user_action.click";
/**
 * Vết hành động người dùng (Breadcrumbs).
 * Chuẩn: OpenTelemetry Browser User Action ('browser.user_action.breadcrumb')
 */
declare const EVENT_BROWSER_USER_ACTION_BREADCRUMB = "browser.user_action.breadcrumb";
/**
 * Điều hướng trang (Navigation / Route Change).
 * Chuẩn: OpenTelemetry BROWSER_NAVIGATION_EVENT_NAME ('browser.navigation')
 */
declare const EVENT_BROWSER_NAVIGATION = "browser.navigation";
/**
 * Đo lường thời gian tải tài nguyên (Images, Scripts, Fonts, CSS).
 * Chuẩn: OpenTelemetry RESOURCE_TIMING_EVENT_NAME ('browser.resource_timing')
 */
declare const EVENT_BROWSER_RESOURCE_TIMING = "browser.resource_timing";
/**
 * Thu thập log console trình duyệt (console.warn, console.error).
 * Chuẩn: OpenTelemetry CONSOLE_LOG_EVENT_NAME ('browser.console')
 */
declare const EVENT_BROWSER_CONSOLE = "browser.console";
/**
 * Tác vụ nặng làm nghẽn Main Thread (>50ms).
 * Chuẩn: OpenTelemetry Long Task ('browser.long_task')
 */
declare const EVENT_BROWSER_LONG_TASK = "browser.long_task";
/**
 * Hiệu năng giật lag khung hình / UI Jank.
 * Chuẩn: OpenTelemetry EVENT_APP_JANK ('app.jank')
 */
declare const EVENT_APP_JANK = "app.jank";
/** Mã định danh sự cố crash duy nhất (Deduplication ID) */
declare const ATTR_APP_CRASH_ID = "app.crash.id";
/** Tên loại ngoại lệ (TypeError, ReferenceError, SIGSEGV...) */
declare const ATTR_EXCEPTION_TYPE = "exception.type";
/** Nội dung chi tiết của ngoại lệ */
declare const ATTR_EXCEPTION_MESSAGE = "exception.message";
/** Vết ngăn xếp ngoại lệ (Stacktrace) */
declare const ATTR_EXCEPTION_STACKTRACE = "exception.stacktrace";
/** Cờ đánh dấu ngoại lệ có thoát ra ngoài làm sập luồng thực thi hay không */
declare const ATTR_EXCEPTION_ESCAPED = "exception.escaped";
/** Mã định danh phiên làm việc (Session ID) */
declare const ATTR_SESSION_ID = "session.id";
/** Mã định danh người dùng */
declare const ATTR_USER_ID = "user.id";
/** Email người dùng */
declare const ATTR_USER_EMAIL = "user.email";
/** Tên hệ điều hành ('Web', 'Android', 'iOS', 'Windows', 'MacOS'...) */
declare const ATTR_OS_NAME = "os.name";
/** Tên dịch vụ / ứng dụng */
declare const ATTR_SERVICE_NAME = "service.name";
/** Phiên bản dịch vụ / ứng dụng */
declare const ATTR_SERVICE_VERSION = "service.version";
/** Môi trường triển khai (production, staging, development) */
declare const ATTR_DEPLOYMENT_ENVIRONMENT = "deployment.environment.name";
/** URL đầy đủ */
declare const ATTR_URL_FULL = "url.full";
/** Đường dẫn URL */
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
     * OTLP Trace Exporter Protobuf chuẩn cho Werci Backend (/v1/traces)
     */
    OTLPTraceExporter: typeof OTLPTraceExporter;
    /**
     * OTLP Log Exporter Protobuf chuẩn cho Werci Backend (/v1/logs)
     */
    OTLPLogExporter: typeof OTLPLogExporter;
    /**
     * OTLP Metric Exporter Protobuf chuẩn cho Werci Backend (/v1/metrics)
     */
    OTLPMetricExporter: typeof OTLPMetricExporter;
    /**
     * Lấy OpenTelemetry Meter để khởi tạo custom instruments
     */
    getMeter: (name?: string) => _opentelemetry_api.Meter | null;
    /**
     * Bật/tắt chế độ debug log ra console
     */
    setDebugMode: (enabled: boolean) => void;
    /**
     * Khởi tạo Werci Web SDK
     */
    init: (config: WerciConfig) => Promise<boolean>;
    /**
     * Đặt thông tin người dùng đang đăng nhập
     */
    setUser: (user: UserContext) => void;
    /**
     * Xóa thông tin người dùng khi đăng xuất
     */
    clearUser: () => void;
    /**
     * Bắt và gửi lỗi thủ công
     */
    captureException: (error: Error | string, extraAttributes?: Record<string, any>) => void;
    /**
     * Bắt sự cố sập ứng dụng (Fatal Crash), tạo Trace Span lỗi gửi về /v1/traces và flush ngay lập tức
     */
    captureCrash: (error: Error | string, attributes?: Record<string, any>) => Promise<{
        traceId: string;
        spanId: string;
    }>;
    /**
     * Thêm một vết hành động của người dùng (Breadcrumb)
     */
    addBreadcrumb: (breadcrumb: Breadcrumb) => void;
    /**
     * Tạo một Trace Span thủ công để theo dõi tác vụ
     */
    trace: <T>(name: string, fn: (span: any) => Promise<T> | T, attributes?: Record<string, any>) => Promise<T>;
    /**
     * Bắt đầu một Span độc lập
     */
    startSpan: (name: string, attributes?: Record<string, any>) => _opentelemetry_api.Span;
    /**
     * Lấy Trace ID và Span ID hiện tại
     */
    getTraceContext: () => {
        traceId?: string;
        spanId?: string;
    };
    /**
     * Thiết lập nhãn nghiệp vụ W3C Baggage (truyền xuyên suốt backend)
     */
    setBaggage: (key: string, value: string) => void;
    /**
     * Lấy nhãn W3C Baggage
     */
    getBaggage: (key: string) => string | undefined;
    /**
     * Ghi nhận chỉ số định lượng (Metrics gửi về /v1/metrics)
     */
    recordMetric: (name: string, value: number, unit?: string, attributes?: Record<string, any>) => void;
    /**
     * Tăng bộ đếm Counter Metric (gửi về /v1/metrics)
     */
    incrementCounter: (name: string, delta?: number, attributes?: Record<string, any>) => void;
    /**
     * Đo lường và gửi chỉ số RAM JS Heap & thiết bị về /v1/metrics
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
     * Đo lường và gửi chỉ số CPU Blocking Time về /v1/metrics
     */
    recordCpuMetrics: (blockingDurationMs?: number) => void;
    /**
     * Đo lường và gửi số lượng request / giây (Throughput) về /v1/metrics
     */
    recordRequestRate: (requestsCount: number, durationSeconds: number, attributes?: Record<string, any>) => number;
    /**
     * Đo lường và gửi tỷ lệ lỗi HTTP 500 về /v1/metrics
     */
    recordErrorRate: (errorCount: number, totalCount: number, attributes?: Record<string, any>) => number;
    /**
     * Đo lường và gửi chi tiết thời gian tải trang (Navigation Timing & TTFB) về /v1/metrics
     */
    recordPageLoadMetrics: () => Record<string, number>;
    /**
     * Lấy thông số môi trường mạng, RAM, CPU
     */
    getDeviceContext: () => DeviceNetworkContext;
    /**
     * Xuất session replay ra file JSON và tự động tải về máy tính người dùng
     */
    downloadReplay: (filename?: string) => void;
    /**
     * Xuất dữ liệu chuỗi JSON và metadata của session replay
     */
    exportReplay: () => {
        events: any[];
        json: string;
        totalEvents: number;
        sizeBytes: number;
    };
    /**
     * Lấy danh sách events rrweb thô trong bộ đệm
     */
    getReplayEvents: () => any[];
    /**
     * Bắt đầu ghi hình replay thủ công
     */
    startReplay: () => void;
    /**
     * Dừng ghi hình replay
     */
    stopReplay: () => void;
    /**
     * Lấy số lượng bản ghi trong bộ đệm ngoại tuyến
     */
    getOfflineQueueLength: () => number;
    /**
     * Đẩy ngay lập tức toàn bộ dữ liệu đang xếp hàng trong buffer
     */
    flush: () => Promise<void>;
    /**
     * Tắt SDK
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
