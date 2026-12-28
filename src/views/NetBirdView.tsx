import { useEffect, useMemo, useState } from "react";

import { VPN_STATE_TONES, type DelayTone } from "../api/format";
import { isTerminalCode, StreamStore, useStream } from "../api/stream";
import { navigate, useApi, useIsMobile } from "../app/context";
import { showError } from "../app/errorStore";
import { usePendingValue } from "../app/hooks";
import { useI18n, type MessageKey, type Translate } from "../app/i18n";
import { Icon } from "../components/Icon";
import { StreamStates } from "../components/StreamBanner";
import {
  Badge,
  Card,
  CopyValue,
  DataLine,
  DetailSection,
  DetailShell,
  Dialog,
  Field,
  NavLine,
  NavLines,
  StateDot,
  Switch,
} from "../components/ui";
import type {
  NetBirdEndpointStatus,
  NetBirdExitNodeStatus,
  NetBirdNetwork,
  NetBirdPeer,
} from "../gen/daemon/started_service_pb";
import { LogoutButton, PingSection } from "./PeerView";
import peerStyles from "./PeerView.module.css";
import { ToolsPageHeader } from "./ToolsView";
import { VPNAuthView } from "./VPNAuthView";
import styles from "./NetBirdView.module.css";

const CONNECTION_STATES: Record<string, { label: MessageKey; tone: DelayTone; order: number }> = {
  connected: { label: "Connected", tone: "good", order: 0 },
  connecting: { label: "Connecting...", tone: "medium", order: 1 },
  idle: { label: "Idle", tone: "good", order: 1 },
  disconnected: { label: "Not connected", tone: "neutral", order: 2 },
};

function peerState(peer: NetBirdPeer) {
  return CONNECTION_STATES[peer.connection] ?? CONNECTION_STATES.disconnected;
}

function peerName(peer: NetBirdPeer) {
  return peer.hostName || peer.netBirdIPs[0] || peer.publicKey;
}

function PeerIndicator({ peer }: { peer: NetBirdPeer }) {
  const { tone } = peerState(peer);
  const idle = peer.connection === "idle";
  return <StateDot tone={idle ? undefined : tone} className={idle ? styles.idle : undefined} />;
}

export function NetBirdView({ tag, title }: { tag: string; title: string }) {
  const api = useApi();
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const [peerKey, setPeerKey] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"networks" | "exit" | null>(null);
  const store = useMemo(
    () => new StreamStore<NetBirdEndpointStatus | null>(
      () => null,
      async ({ signal, update }) => {
        for await (const endpoint of api.client.subscribeNetBirdStatus({ endpointTag: tag }, { signal })) {
          endpoint.peers.sort((a, b) =>
            peerState(a).order - peerState(b).order || peerName(a).localeCompare(peerName(b)),
          );
          update(() => endpoint);
        }
      },
    ),
    [api, tag],
  );
  const stream = useStream(store);
  const endpoint = stream.data;
  const status = endpoint?.status;
  const exit = endpoint?.exitNode;
  const terminalError = isTerminalCode(stream.errorCode) ? stream.error : undefined;
  useEffect(() => {
    if (terminalError) {
      showError(terminalError);
      navigate("tools");
    }
  }, [terminalError]);

  const self = endpoint?.self;
  const isSelf = self?.publicKey === peerKey;
  const peer = isSelf ? self : endpoint?.peers.find((item) => item.publicKey === peerKey);
  const hasNetworks = !!self && endpoint.networks.length > 0;
  const hasExitNodes = !!self && !!exit && (
    endpoint.exitNodes.length > 0 || exit.defaultExitNode !== "" ||
    exit.selection?.mode === "peer" || exit.selection?.mode === "network"
  );
  useEffect(() => {
    if (!peer) setPeerKey(null);
    if ((dialog === "networks" && !hasNetworks) || (dialog === "exit" && !hasExitNodes)) setDialog(null);
  }, [peer, dialog, hasNetworks, hasExitNodes]);
  const detail = peer && (
    <DetailShell
      key={peer.publicKey}
      title={peerName(peer)}
      backLabel={title}
      onClose={() => setPeerKey(null)}
      accessory={!isSelf && (
        <Badge tone={peerState(peer).tone}>{t(peerState(peer).label)}</Badge>
      )}
    >
      <PeerDetails peer={peer} isSelf={isSelf} tag={tag} onClose={() => setPeerKey(null)} />
    </DetailShell>
  );
  if (isMobile && detail) return detail;

  const canLogin = endpoint && !endpoint.registered && status?.state === "error";

  return (
    <div className="page">
      <ToolsPageHeader title={title} />
      {!terminalError && (
        <StreamStates
          snapshot={stream}
          loaded={!!endpoint}
          empty={!status}
          emptyIcon="hub"
          emptyMessage={t("Endpoint not found")}
        />
      )}
      {endpoint && status && (
        <div className="settings-stack">
          <div>
            <div className="list-section-title">{t("Status")}</div>
            <Card>
              <NavLines>
                <NavLine
                  icon="power_settings_new"
                  label={t("State")}
                  value={<><StateDot tone={VPN_STATE_TONES[status.state]} />{status.stateText}</>}
                />
                {status.lastError && (
                  <NavLine
                    icon="info"
                    label={t("Last error")}
                    value={<CopyValue value={status.lastError} />}
                  />
                )}
                {canLogin && (
                  <NavLine
                    icon="key"
                    label={t("Reauthenticate")}
                    onClick={() => void api.client.netBirdLogin({ endpointTag: tag }).catch(showError)}
                  />
                )}
                {self && (
                  <NavLine
                    icon="computer"
                    label={t("This device")}
                    value={peerName(self)}
                    chevron
                    onClick={() => setPeerKey(self.publicKey)}
                  />
                )}
                {hasExitNodes && (
                  <NavLine
                    icon="router"
                    label={t("Exit node")}
                    value={exitNodeText(endpoint, exit, t)}
                    chevron
                    onClick={() => setDialog("exit")}
                  />
                )}
                {hasNetworks && (
                  <NavLine
                    icon="hub"
                    label={t("Networks")}
                    value={`${endpoint.networks.filter((network) => network.enabled).length}/${endpoint.networks.length}`}
                    chevron
                    onClick={() => setDialog("networks")}
                  />
                )}
              </NavLines>
            </Card>
          </div>
          {status.authChallenge && (
            <VPNAuthView key={status.authChallenge.id} endpoint={status} challenge={status.authChallenge} />
          )}
          {endpoint.peers.length > 0 && (
            <div>
              <div className="list-section-title">{t("Devices")}</div>
              <div className={peerStyles.peerList}>
                {endpoint.peers.map((peer) => (
                  <div key={peer.publicKey} className={peerStyles.peerItem}>
                    <button
                      type="button"
                      className={peerStyles.peerItemMain}
                      onClick={() => setPeerKey(peer.publicKey)}
                    >
                      <PeerIndicator peer={peer} />
                      <span className="peer-name">{peerName(peer)}</span>
                      <span className="peer-address">{peer.netBirdIPs[0]}</span>
                      {(peer.exitNodeOption || peer.expired) && (
                        <span className="badges">
                          {peer.exitNodeOption && <Badge tone="info">{t("Exit node")}</Badge>}
                          {peer.expired && <Badge tone="danger">{t("Expired")}</Badge>}
                        </span>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          {hasExitNodes && dialog === "exit" && (
            <ExitNodePicker endpoint={endpoint} exit={exit} tag={tag} onClose={() => setDialog(null)} />
          )}
          {hasNetworks && dialog === "networks" && (
            <Dialog onClose={() => setDialog(null)}>
              <h3>{t("Networks")}</h3>
              {endpoint.networks.map((network) => (
                <NetworkRow key={network.id} network={network} tag={tag} />
              ))}
            </Dialog>
          )}
        </div>
      )}
      {detail}
    </div>
  );
}

function PeerDetails({ peer, tag, isSelf, onClose }: {
  peer: NetBirdPeer;
  tag: string;
  isSelf: boolean;
  onClose: () => void;
}) {
  const api = useApi();
  const { t } = useI18n();
  return (
    <>
      {isSelf && (
        <div className="row-actions">
          <LogoutButton
            message={t("Log out from this NetBird network?")}
            onLogout={() => void api.client.netBirdLogout({ endpointTag: tag }).then(onClose, showError)}
          />
        </div>
      )}
      <DetailSection title={t("Addresses")}>
        {peer.fqdn && <DataLine label="FQDN" value={<CopyValue value={peer.fqdn.replace(/\.$/, "")} />} />}
        {peer.netBirdIPs.map((address) => (
          <DataLine
            key={address}
            label={address.includes(":") ? "IPv6" : "IPv4"}
            value={<CopyValue value={address} />}
          />
        ))}
      </DetailSection>
      {!isSelf && !peer.expired && (
        <PingSection
          connection={peer.connection === "connected" ? {
            isDirect: !peer.relayed,
            endpoint: peer.endpoint,
            relayServer: peer.relayServer,
          } : undefined}
          run={(signal) => api.client.startNetBirdPing(
            { endpointTag: tag, publicKey: peer.publicKey },
            { signal },
          )}
        />
      )}
      {(peer.expired || peer.exitNodeOption) && (
        <DetailSection title={t("Details")}>
          {peer.expired && <DataLine label={t("Key expiry")} value={t("Expired")} />}
          {peer.exitNodeOption && (
            <DataLine label={t("Exit node")} value={peer.exitNode ? t("Active") : t("Available")} />
          )}
        </DetailSection>
      )}
    </>
  );
}

function NetworkRow({ tag, network }: { tag: string; network: NetBirdNetwork }) {
  const api = useApi();
  const [enabled, setEnabled] = usePendingValue(network.enabled);
  const update = (enabled: boolean) => {
    setEnabled(enabled);
    void api.client.setNetBirdNetworks({ endpointTag: tag, networkIDs: [network.id], enabled }).catch((error) => {
      setEnabled(null);
      showError(error);
    });
  };

  return (
    <div className="settings-row">
      <StateDot tone={network.routes.some((route) => route.activePeer) ? "good" : undefined} />
      <div className="settings-row-label">
        {network.id}
        <div className="peer-address">
          {network.routes.flatMap((route) => route.prefix || route.domains).join(", ")}
        </div>
      </div>
      <Switch label={network.id} value={enabled} onChange={update} />
    </div>
  );
}

function peerNameForKey(endpoint: NetBirdEndpointStatus, key: string) {
  const peer = endpoint.peers.find((peer) => peer.publicKey === key);
  return peer ? peerName(peer) : key;
}

function exitNodeText(endpoint: NetBirdEndpointStatus, exit: NetBirdExitNodeStatus, t: Translate) {
  const active = [exit.ipv4, exit.ipv6].flatMap((node) => node ? [peerNameForKey(endpoint, node.publicKey)] : []);
  if (active.length > 0) return [...new Set(active)].join(", ");
  const { selection, defaultExitNode } = exit;
  if (selection?.mode === "disabled") return t("Disabled");
  if (exit.error) return t("Unavailable");
  if (selection?.mode === "default" && !defaultExitNode) return t("Default");
  if (endpoint.status?.state === "connected") return t("Not connected");
  if (selection?.mode === "peer") return peerNameForKey(endpoint, selection.publicKey);
  return selection?.networkID || defaultExitNode;
}

function ExitNodePicker({ endpoint, exit, tag, onClose }: {
  endpoint: NetBirdEndpointStatus;
  exit: NetBirdExitNodeStatus;
  tag: string;
  onClose: () => void;
}) {
  const api = useApi();
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(query);
  const candidates = endpoint.peers.filter((peer) => peer.exitNodeOption);
  const peers = candidates.filter((peer) => matches(peerName(peer)) || peer.netBirdIPs.some(matches));
  const networks = endpoint.exitNodes.filter((network) => matches(network.id));
  const current = exit.selection;
  const missingNetwork = current?.mode === "network" && !endpoint.exitNodes.some((n) => n.id === current.networkID);
  const missingPeer = current?.mode === "peer" && !candidates.some((peer) => peer.publicKey === current.publicKey);

  const row = (mode: "default" | "disabled" | "network" | "peer", id: string, peer?: NetBirdPeer) => {
    const networkID = mode === "network" ? id : "";
    const publicKey = mode === "peer" ? id : "";
    const name = peer ? peerName(peer) : publicKey ? peerNameForKey(endpoint, publicKey) : id;
    const selected = current?.mode === mode && current.networkID === networkID && current.publicKey === publicKey;
    const families = (["ipv4", "ipv6"] as const).flatMap((family) => {
      const node = exit[family];
      const active = (networkID && node?.networkID === networkID) || (publicKey && node?.publicKey === publicKey);
      return active ? [family === "ipv4" ? "IPv4" : "IPv6"] : [];
    });
    const caption = mode === "default" ? exit.defaultExitNode : peer?.netBirdIPs[0];
    return (
      <button
        type="button"
        className="peer-row"
        key={mode + networkID + publicKey}
        onClick={() => void api.client.setNetBirdExitNode({
          endpointTag: tag,
          selection: { mode, networkID, publicKey },
        }).then(onClose, showError)}
      >
        {peer && <PeerIndicator peer={peer} />}
        <span className={styles.option}>
          <span className="peer-name">{name}</span>
          {caption && <span className="peer-address">{caption}</span>}
          {families.length > 0 && <span className={styles.active}>{t("Active")} ({families.join(", ")})</span>}
          {selected && exit.error && <span className={styles.error}>{exit.error}</span>}
        </span>
        {selected && <span className="badges"><Icon name="check" size={14} /></span>}
      </button>
    );
  };

  return (
    <Dialog onClose={onClose}>
      <h3>{t("Exit node")}</h3>
      <Field label={t("Search")}>
        <input className="input" value={search} onChange={(event) => setSearch(event.target.value)} />
      </Field>
      {row("default", t("Default"))}
      {row("disabled", t("Disabled"))}
      {missingNetwork && row("network", current.networkID)}
      {missingPeer && row("peer", current.publicKey)}
      {networks.length > 0 && <div className="list-section-title">{t("Networks")}</div>}
      {networks.map((network) => row("network", network.id))}
      {peers.length > 0 && <div className="list-section-title">{t("Devices")}</div>}
      {peers.map((peer) => row("peer", peer.publicKey, peer))}
    </Dialog>
  );
}
