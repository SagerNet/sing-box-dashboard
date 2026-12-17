import type { DescMessage, DescMethodBiDiStreaming } from "@bufbuild/protobuf";
import type { Client, Transport } from "@connectrpc/connect";
import { createClient } from "@connectrpc/connect";
import { createGrpcWebTransport } from "@connectrpc/connect-web";

import { MIN_API_VERSION } from "../app/capabilities";
import type { Translate } from "../app/i18n";
import {
  Connection,
  ConnectionEventType,
  type ConnectionEvents,
  DeprecatedWarning,
  Group,
  GroupItem,
  LogLevel,
  ServiceStatus,
  StartedService,
  Status,
  TailscaleEndpointStatus,
  USBIPServerStatus,
  type VPNEndpointStatus,
} from "../gen/daemon/started_service_pb";
import { isLoopbackHost } from "../lib/connectivity";
import {
  openBidirectionalStream,
  type BidirectionalStream,
  type BidirectionalStreamHandlers,
} from "./bidirectional";
import { serverConnectUrl, type Server } from "./config";
import { consumeBatches, StreamStore } from "./stream";
import { unifiedVPN, type VPNData, type VPNResponse, type VPNService } from "./vpn";
import { legacyVPN } from "./vpnLegacy";

export const STATUS_HISTORY_LENGTH = 30;
const LOG_MAX_ENTRIES = 3000;
const CLOSED_CONNECTIONS_MAX = 1000;

export interface ServiceStatusData {
  status: ServiceStatus | null;
  serverInfo: ServerInfo | null;
}

export interface StatusData {
  current: Status | null;
  uplinkHistory: number[];
  downlinkHistory: number[];
}

export interface GroupsData {
  groups: Group[];
  loaded: boolean;
}

export interface ClashModeData {
  modeList: string[];
  currentMode: string;
  loaded: boolean;
}

export interface LogEntry {
  id: number;
  level: LogLevel;
  message: string;
}

export interface LogsData {
  entries: LogEntry[];
  defaultLevel: LogLevel | null;
}

export interface ConnectionRow {
  connection: Connection;
  uplinkRate: number;
  downlinkRate: number;
  uplinkTotal: bigint;
  downlinkTotal: bigint;
  closedAt: number | null;
}

export interface ConnectionsData {
  rows: Map<string, ConnectionRow>;
  loaded: boolean;
}

export interface OutboundsData {
  outbounds: GroupItem[];
  loaded: boolean;
}

export interface TailscaleData {
  endpoints: TailscaleEndpointStatus[];
  loaded: boolean;
}

export interface UsbipData {
  servers: USBIPServerStatus[];
  loaded: boolean;
}

export interface ServerInfo {
  version: string;
  apiVersion: number;
}

const SUBSCRIPTION_INTERVAL = 1_000_000_000n;

export function createRemoteClient(config: Server, language: string) {
  return createClient(
    StartedService,
    createGrpcWebTransport({
      baseUrl: serverConnectUrl(config.url),
      interceptors: [
        (next) => (request) => {
          request.header.set("Accept-Language", language);
          if (config.secret) {
            request.header.set("Authorization", `Bearer ${config.secret}`);
          }
          return next(request);
        },
      ],
    }),
  );
}

export class DaemonApi {
  readonly config: Server;
  readonly client: Client<typeof StartedService>;
  private readonly bidirectionalTransport: Transport | undefined;
  private readonly language: string;

  readonly serviceStatus: StreamStore<ServiceStatusData>;
  readonly status: StreamStore<StatusData>;
  readonly groups: StreamStore<GroupsData>;
  readonly clashMode: StreamStore<ClashModeData>;
  readonly logs: StreamStore<LogsData>;
  readonly connections: StreamStore<ConnectionsData>;
  readonly outbounds: StreamStore<OutboundsData>;
  readonly tailscale: StreamStore<TailscaleData>;
  readonly vpn: StreamStore<VPNData>;
  readonly usbip: StreamStore<UsbipData>;

  private vpnService: VPNService;

  private logSequence = 0;

  constructor(config: Server, language: string, t: Translate, transport?: Transport) {
    this.config = config;
    this.language = language;
    this.bidirectionalTransport = transport ? withLanguageHeader(transport, language) : undefined;
    this.client = this.bidirectionalTransport
      ? createClient(StartedService, this.bidirectionalTransport)
      : createRemoteClient(config, language);
    const unified = unifiedVPN(this.client);
    const legacy = legacyVPN(this.client, t);
    this.vpnService = unified;
    this.serviceStatus = new StreamStore<ServiceStatusData>(
      () => ({ status: null, serverInfo: null }),
      async ({ signal, update }) => {
        const serverInfo = await this.client.getVersion({}, { signal });
        this.vpnService = serverInfo.apiVersion >= MIN_API_VERSION.unifiedVPN ? unified : legacy;
        this.vpn.reconnectNow();
        for await (const status of this.client.subscribeServiceStatus({}, { signal })) {
          update(() => ({ status, serverInfo }));
        }
      },
    );

    this.status = new StreamStore<StatusData>(
      () => ({ current: null, uplinkHistory: [], downlinkHistory: [] }),
      async ({ signal, update }) => {
        for await (const message of this.client.subscribeStatus(
          { interval: SUBSCRIPTION_INTERVAL },
          { signal },
        )) {
          update((data) => ({
            current: message,
            uplinkHistory: appendHistory(data.uplinkHistory, Number(message.uplink)),
            downlinkHistory: appendHistory(data.downlinkHistory, Number(message.downlink)),
          }));
        }
      },
    );

    this.groups = new StreamStore<GroupsData>(
      () => ({ groups: [], loaded: false }),
      async ({ signal, update }) => {
        for await (const message of this.client.subscribeGroups({}, { signal })) {
          update(() => ({ groups: message.group, loaded: true }));
        }
      },
    );

    this.clashMode = new StreamStore<ClashModeData>(
      () => ({ modeList: [], currentMode: "", loaded: false }),
      async ({ signal, update }) => {
        const initial = await this.client.getClashModeStatus({}, { signal });
        update(() => ({
          modeList: initial.modeList,
          currentMode: initial.currentMode,
          loaded: true,
        }));
        for await (const message of this.client.subscribeClashMode({}, { signal })) {
          update((data) => ({ ...data, currentMode: message.mode }));
        }
      },
    );

    this.logs = new StreamStore<LogsData>(
      () => ({ entries: [], defaultLevel: null }),
      async ({ signal, update }) => {
        await consumeBatches(this.client.subscribeLog({}, { signal }), signal, (batch) => {
          update((data) => {
            let entries = data.entries;
            let defaultLevel = data.defaultLevel;
            const appended: LogEntry[] = [];
            for (const message of batch) {
              if (message.reset) {
                entries = [];
                appended.length = 0;
              }
              if (message.defaultLevel !== undefined) {
                defaultLevel = message.defaultLevel;
              }
              for (const logMessage of message.messages) {
                appended.push({
                  id: this.logSequence++,
                  level: logMessage.level,
                  message: logMessage.message,
                });
              }
            }
            entries = entries.concat(appended);
            if (entries.length > LOG_MAX_ENTRIES) {
              entries = entries.slice(entries.length - LOG_MAX_ENTRIES);
            }
            return { ...data, entries, defaultLevel };
          });
        });
      },
    );

    this.connections = new StreamStore<ConnectionsData>(
      () => ({ rows: new Map(), loaded: false }),
      async ({ signal, update }) => {
        const source = this.client.subscribeConnections({ interval: SUBSCRIPTION_INTERVAL }, { signal });
        await consumeBatches(source, signal, (batch) => {
          update((data) => applyConnectionEvents(data, batch));
        });
      },
      true,
    );

    this.outbounds = new StreamStore<OutboundsData>(
      () => ({ outbounds: [], loaded: false }),
      async ({ signal, update }) => {
        for await (const message of this.client.subscribeOutbounds({}, { signal })) {
          update(() => ({ outbounds: message.outbounds, loaded: true }));
        }
      },
    );

    this.tailscale = new StreamStore<TailscaleData>(
      () => ({ endpoints: [], loaded: false }),
      async ({ signal, update }) => {
        for await (const message of this.client.subscribeTailscaleStatus({}, { signal })) {
          update(() => ({ endpoints: message.endpoints, loaded: true }));
        }
      },
    );

    this.vpn = new StreamStore<VPNData>(
      () => ({ endpoints: [], loaded: false }),
      (context) => this.vpnService.subscribe(context),
    );

    this.usbip = new StreamStore<UsbipData>(
      () => ({ servers: [], loaded: false }),
      async ({ signal, update }) => {
        for await (const message of this.client.subscribeUSBIPServerStatus({}, { signal })) {
          update(() => ({ servers: message.servers, loaded: true }));
        }
      },
    );
  }

  get isLocal(): boolean {
    return this.bidirectionalTransport !== undefined || isLoopbackHost(new URL(serverConnectUrl(this.config.url)).hostname);
  }

  openBidirectionalStream<I extends DescMessage, O extends DescMessage>(
    method: DescMethodBiDiStreaming<I, O>,
    handlers: BidirectionalStreamHandlers<O>,
  ): BidirectionalStream<I> {
    return openBidirectionalStream(
      this.config,
      this.language,
      method,
      handlers,
      this.bidirectionalTransport,
    );
  }

  retryNow(): void {
    this.serviceStatus.retryNow();
    this.status.retryNow();
    this.groups.retryNow();
    this.clashMode.retryNow();
    this.logs.retryNow();
    this.connections.retryNow();
    this.outbounds.retryNow();
    this.tailscale.retryNow();
    this.vpn.retryNow();
    this.usbip.retryNow();
  }

  reconnectNow(): void {
    this.serviceStatus.reconnectNow();
    this.status.reconnectNow();
    this.groups.reconnectNow();
    this.clashMode.reconnectNow();
    this.logs.reconnectNow();
    this.connections.reconnectNow();
    this.outbounds.reconnectNow();
    this.tailscale.reconnectNow();
    this.usbip.reconnectNow();
  }

  async urlTest(outboundTag: string): Promise<void> {
    await this.client.uRLTest({ outboundTag });
  }

  async selectOutbound(groupTag: string, outboundTag: string): Promise<void> {
    await this.client.selectOutbound({ groupTag, outboundTag });
  }

  async setGroupExpand(groupTag: string, isExpand: boolean): Promise<void> {
    await this.client.setGroupExpand({ groupTag, isExpand });
  }

  async setClashMode(mode: string): Promise<void> {
    await this.client.setClashMode({ mode });
  }

  async closeConnection(id: string): Promise<void> {
    await this.client.closeConnection({ id });
  }

  async closeAllConnections(): Promise<void> {
    await this.client.closeAllConnections({});
  }

  async clearLogs(): Promise<void> {
    await this.client.clearLogs({});
  }

  async getStartedAt(): Promise<number> {
    const response = await this.client.getStartedAt({});
    return Number(response.startedAt);
  }

  async getDeprecatedWarnings(): Promise<DeprecatedWarning[]> {
    const response = await this.client.getDeprecatedWarnings({});
    return response.warnings;
  }

  submitVPNAuthResponse(endpoint: VPNEndpointStatus, challengeID: string, response: VPNResponse): Promise<void> {
    return this.vpnService.submit(endpoint, challengeID, response);
  }

  async setTailscaleExitNode(endpointTag: string, stableID: string): Promise<void> {
    await this.client.setTailscaleExitNode({ endpointTag, stableID });
  }

  async tailscaleLogout(endpointTag: string): Promise<void> {
    await this.client.tailscaleLogout({ endpointTag });
  }

  async tailscaleReauthenticate(endpointTag: string): Promise<void> {
    await this.client.tailscaleReauthenticate({ endpointTag });
  }
}

function withLanguageHeader(transport: Transport, language: string): Transport {
  const addLanguage = (header: HeadersInit | undefined) => {
    const result = new Headers(header);
    result.set("Accept-Language", language);
    return result;
  };
  return {
    unary: (method, signal, timeoutMs, header, input, contextValues) =>
      transport.unary(method, signal, timeoutMs, addLanguage(header), input, contextValues),
    stream: (method, signal, timeoutMs, header, input, contextValues) =>
      transport.stream(method, signal, timeoutMs, addLanguage(header), input, contextValues),
  };
}

function appendHistory(history: number[], value: number): number[] {
  const next = history.concat(value);
  if (next.length > STATUS_HISTORY_LENGTH) {
    return next.slice(next.length - STATUS_HISTORY_LENGTH);
  }
  return next;
}

function applyConnectionEvents(data: ConnectionsData, batch: ConnectionEvents[]): ConnectionsData {
  let rows = new Map(data.rows);
  for (const message of batch) {
    if (message.reset) {
      rows = new Map();
    }
    for (const event of message.events) {
      switch (event.type) {
        case ConnectionEventType.CONNECTION_EVENT_NEW: {
          if (!event.connection) {
            break;
          }
          rows.set(event.id, {
            connection: event.connection,
            uplinkRate: 0,
            downlinkRate: 0,
            uplinkTotal: event.connection.uplinkTotal,
            downlinkTotal: event.connection.downlinkTotal,
            closedAt: event.connection.closedAt > 0n ? Number(event.connection.closedAt) : null,
          });
          break;
        }
        case ConnectionEventType.CONNECTION_EVENT_UPDATE: {
          const row = rows.get(event.id);
          if (!row) {
            break;
          }
          rows.set(event.id, {
            ...row,
            uplinkRate: Number(event.uplinkDelta),
            downlinkRate: Number(event.downlinkDelta),
            uplinkTotal: row.uplinkTotal + event.uplinkDelta,
            downlinkTotal: row.downlinkTotal + event.downlinkDelta,
          });
          break;
        }
        case ConnectionEventType.CONNECTION_EVENT_CLOSED: {
          const row = rows.get(event.id);
          const closedAt = event.closedAt > 0n ? Number(event.closedAt) : Date.now();
          if (event.connection) {
            rows.set(event.id, {
              connection: event.connection,
              uplinkRate: 0,
              downlinkRate: 0,
              uplinkTotal: event.connection.uplinkTotal,
              downlinkTotal: event.connection.downlinkTotal,
              closedAt,
            });
          } else if (row) {
            rows.set(event.id, {
              ...row,
              uplinkRate: 0,
              downlinkRate: 0,
              closedAt,
            });
          }
          break;
        }
      }
    }
  }
  pruneClosedRows(rows);
  return { rows, loaded: true };
}

function pruneClosedRows(rows: Map<string, ConnectionRow>) {
  let closedCount = 0;
  for (const row of rows.values()) {
    if (row.closedAt !== null) {
      closedCount += 1;
    }
  }
  if (closedCount <= CLOSED_CONNECTIONS_MAX) {
    return;
  }
  const closedRows: { id: string; closedAt: number }[] = [];
  for (const [id, row] of rows) {
    if (row.closedAt !== null) {
      closedRows.push({ id, closedAt: row.closedAt });
    }
  }
  closedRows.sort((left, right) => left.closedAt - right.closedAt);
  for (let i = 0; i < closedRows.length - CLOSED_CONNECTIONS_MAX; i++) {
    rows.delete(closedRows[i].id);
  }
}
