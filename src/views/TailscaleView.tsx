import { useEffect, useState, type DragEvent } from "react";

import { formatRelativeTime, isHttpUrl, type DelayTone } from "../api/format";
import { useStream } from "../api/stream";
import { useSupportsCapability } from "../app/capabilities";
import { navigate, useApi, useIsMobile, useNow } from "../app/context";
import { showError } from "../app/errorStore";
import { useI18n, type Translate } from "../app/i18n";
import { Icon } from "../components/Icon";
import { StreamStates } from "../components/StreamBanner";
import {
  Badge,
  Button,
  Card,
  CopyValue,
  DataLine,
  DetailSection,
  DetailShell,
  Dialog,
  Field,
  MenuItem,
  NavLine,
  NavLines,
  OthersMenu,
  QRCode,
  StateDot,
} from "../components/ui";
import type {
  TailscaleEndpointStatus,
  TailscalePeer,
} from "../gen/daemon/started_service_pb";
import { cx } from "../lib/cx";
import { allPeers, loadSSHPrefs, peerDisplayName, peerSSHAvailable } from "../lib/tailscaleSSH";
import { useTaildropSendSessions } from "../lib/taildropSend";
import { LogoutButton, PingSection } from "./PeerView";
import peerStyles from "./PeerView.module.css";
import { taildropPath, useTaildropSend } from "./TaildropView";
import { useTailscaleSSH } from "./TailscaleSSHConnect";
import { ToolsPageHeader } from "./ToolsView";
import styles from "./TailscaleView.module.css";

export function TailscaleEndpointView(props: { tag: string }) {
  const api = useApi();
  const { t } = useI18n();
  const tailscale = useStream(api.tailscale);
  const isMobile = useIsMobile();
  const [peerDetail, setPeerDetail] = useState<string | null>(null);
  const [exitPickerOpen, setExitPickerOpen] = useState(false);
  const [authQROpen, setAuthQROpen] = useState(false);
  const endpoint = tailscale.data.endpoints.find((entry) => entry.endpointTag === props.tag);
  const ssh = useTailscaleSSH(endpoint);
  const taildropSupported = useSupportsCapability("taildrop");
  const reauthenticateSupported = useSupportsCapability("tailscaleReauthenticate");
  const taildrop = useTaildropSend(props.tag);
  const taildropSessions = useTaildropSendSessions(api, props.tag);
  const taildropSending = taildropSessions.length > 0;
  const taildropFailed = taildropSessions.some((session) => session.error !== "");

  const peers = allPeers(endpoint);
  const exitNodeCandidates = peers.filter((peer) => peer.exitNodeOption);
  const running = endpoint?.backendState === "Running";
  const authURL = endpoint?.backendState === "Stopped" ? "" : endpoint?.authURL;
  useEffect(() => {
    if (!running) {
      setPeerDetail(null);
      setExitPickerOpen(false);
    }
    if (!authURL) setAuthQROpen(false);
  }, [running, authURL]);
  const isSelf = peerDetail === "self";
  const detailPeer = isSelf ? endpoint?.self : peers.find((peer) => peer.stableID === peerDetail);
  const canSendFiles = (peer: TailscalePeer) =>
    taildropSupported &&
    running &&
    endpoint.canShareFiles &&
    peer.online &&
    peer.canReceiveFiles;
  const detailCanSendFiles = detailPeer !== undefined && !isSelf && canSendFiles(detailPeer);

  const dialogs = (
    <>
      {running && exitPickerOpen && (
        <ExitNodePicker
          endpoint={endpoint}
          candidates={exitNodeCandidates}
          onClose={() => setExitPickerOpen(false)}
        />
      )}
      {authQROpen && authURL && (
        <Dialog onClose={() => setAuthQROpen(false)}>
          <h3>{t("Auth URL")}</h3>
          <QRCode value={authURL} />
          <CopyValue value={authURL} className={styles.qrCopy} />
        </Dialog>
      )}
      {ssh.element}
      {running && taildrop.element}
    </>
  );

  const detail = running && detailPeer && (
    <DetailShell
      backLabel="Tailscale"
      title={peerDisplayName(detailPeer)}
      accessory={
        !isSelf && (
          <Badge tone={detailPeer.online ? "good" : "neutral"}>
            {detailPeer.online ? t("Connected") : t("Not connected")}
          </Badge>
        )
      }
      onClose={() => setPeerDetail(null)}
    >
      <PeerDetailBody
        endpoint={endpoint}
        peer={detailPeer}
        isSelf={isSelf}
        onClose={() => setPeerDetail(null)}
        onConnectSSH={() => ssh.connect(detailPeer)}
        onEditSSH={() => ssh.prompt(detailPeer)}
        onPickFiles={detailCanSendFiles ? () => taildrop.pick(detailPeer) : undefined}
        onDropFiles={
          detailCanSendFiles ? (files) => taildrop.send(detailPeer, files) : undefined
        }
      />
    </DetailShell>
  );

  if (isMobile && detail) {
    return (
      <>
        {detail}
        {dialogs}
      </>
    );
  }

  return (
    <div className="page">
      <ToolsPageHeader
        title={
          tailscale.data.endpoints.length > 1 && props.tag !== ""
            ? t("Tailscale: {tag}", { tag: props.tag })
            : "Tailscale"
        }
      />
      <StreamStates
        snapshot={tailscale}
        loaded={tailscale.data.loaded}
        empty={!endpoint}
        emptyIcon="hub"
        emptyMessage={t("Endpoint not found")}
      />
      {endpoint && (
        <div className="settings-stack">
          <StatusCard
            endpoint={endpoint}
            authURL={authURL}
            hasExitNodes={exitNodeCandidates.length > 0}
            hasTaildrop={taildropSupported}
            hasSending={taildropSending}
            hasFailedSend={taildropFailed}
            onShowSelf={() => setPeerDetail("self")}
            onOpenExitPicker={() => setExitPickerOpen(true)}
            onOpenAuthQR={() => setAuthQROpen(true)}
            onReauthenticate={
              reauthenticateSupported
                ? () => void api.tailscaleReauthenticate(props.tag).catch(showError)
                : undefined
            }
            onOpenTaildrop={() => navigate(taildropPath(props.tag))}
          />
          {running && peers.length > 0 && (
            <PeerSections
              endpoint={endpoint}
              canSendFiles={canSendFiles}
              onShowPeer={setPeerDetail}
              onConnectSSH={ssh.connect}
              onSendFiles={taildrop.send}
            />
          )}
        </div>
      )}
      {detail}
      {dialogs}
    </div>
  );
}

function taildropLineValue(
  endpoint: TailscaleEndpointStatus,
  sending: boolean,
  t: Translate,
): string {
  if (endpoint.waitingFileCount > 0) {
    return t("{count} files", { count: endpoint.waitingFileCount });
  }
  if (endpoint.receivingFileCount > 0) {
    return t("Receive");
  }
  return sending ? t("Send") : "";
}

const BACKEND_STATE_TONES: Record<string, DelayTone> = {
  Running: "good",
  NeedsLogin: "bad",
  NeedsMachineAuth: "bad",
  Starting: "medium",
};

function StatusCard(props: {
  endpoint: TailscaleEndpointStatus;
  authURL?: string;
  hasExitNodes: boolean;
  hasTaildrop: boolean;
  hasSending: boolean;
  hasFailedSend: boolean;
  onShowSelf: () => void;
  onOpenExitPicker: () => void;
  onOpenAuthQR: () => void;
  onReauthenticate?: () => void;
  onOpenTaildrop: () => void;
}) {
  const { t } = useI18n();
  const endpoint = props.endpoint;
  const running = endpoint.backendState === "Running";

  return (
    <div>
      <div className="list-section-title">{t("Status")}</div>
      <Card>
        <NavLines>
          <NavLine
            icon="power_settings_new"
            label={t("State")}
            value={
              <>
                <StateDot tone={BACKEND_STATE_TONES[endpoint.backendState] ?? "neutral"} />
                {endpoint.stateText}
              </>
            }
          />
          {running && endpoint.self && (
            <NavLine
              icon="computer"
              label={t("This device")}
              value={peerDisplayName(endpoint.self)}
              chevron
              onClick={props.onShowSelf}
            />
          )}
          {running && props.hasExitNodes && (
            <NavLine
              icon="router"
              label={t("Exit node")}
              value={endpoint.exitNode ? peerDisplayName(endpoint.exitNode) : t("Disabled")}
              chevron
              onClick={props.onOpenExitPicker}
            />
          )}
          {running &&
            props.hasTaildrop &&
            (endpoint.waitingFileCount > 0 ||
              endpoint.receivingFileCount > 0 ||
              props.hasSending) && (
              <NavLine
                icon="download"
                label="Taildrop"
                value={
                  props.hasFailedSend ? (
                    <Badge tone="danger">!</Badge>
                  ) : (
                    taildropLineValue(endpoint, props.hasSending, t)
                  )
                }
                chevron
                onClick={props.onOpenTaildrop}
              />
            )}
          {props.authURL && (
            <>
              {isHttpUrl(props.authURL) && (
                <NavLine icon="open_in_new" label={t("Open auth URL")} href={props.authURL} />
              )}
              <NavLine
                icon="qr_code"
                label={t("Show auth URL QR code")}
                onClick={props.onOpenAuthQR}
              />
            </>
          )}
          {props.onReauthenticate &&
            endpoint.backendState === "NeedsLogin" &&
            !props.authURL &&
            !endpoint.keyAuth && (
              <NavLine icon="key" label={t("Reauthenticate")} onClick={props.onReauthenticate} />
            )}
        </NavLines>
      </Card>
    </div>
  );
}

function PeerSections(props: {
  endpoint: TailscaleEndpointStatus;
  canSendFiles: (peer: TailscalePeer) => boolean;
  onShowPeer: (id: string) => void;
  onConnectSSH: (peer: TailscalePeer) => void;
  onSendFiles: (peer: TailscalePeer, files: File[]) => void;
}) {
  const groups = props.endpoint.userGroups.flatMap((group) =>
    group.peers.length > 0 ? [{ group, peers: group.peers }] : [],
  );

  return (
    <>
      {groups.map(({ group, peers }) => (
        <div key={group.userID.toString()}>
          <div className="list-section-title">{group.displayName || group.loginName}</div>
          <div className={peerStyles.peerList}>
            {peers.map((peer) => (
              <PeerRow
                key={peer.stableID}
                peer={peer}
                onOpen={() => props.onShowPeer(peer.stableID)}
                onConnectSSH={
                  peerSSHAvailable(peer)
                    ? () => props.onConnectSSH(peer)
                    : undefined
                }
                onSendFiles={
                  props.canSendFiles(peer) ? (files) => props.onSendFiles(peer, files) : undefined
                }
              />
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

function useFileDrop(onFiles: ((files: File[]) => void) | undefined) {
  const [active, setActive] = useState(false);
  if (onFiles === undefined) {
    return { active: false, props: {} };
  }
  return {
    active,
    props: {
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!event.dataTransfer.types.includes("Files")) {
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setActive(true);
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        const target = event.relatedTarget;
        if (target instanceof Node && event.currentTarget.contains(target)) {
          return;
        }
        setActive(false);
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        event.preventDefault();
        setActive(false);
        onFiles(Array.from(event.dataTransfer.files));
      },
    },
  };
}

function PeerRow(props: {
  peer: TailscalePeer;
  onOpen: () => void;
  onConnectSSH?: () => void;
  onSendFiles?: (files: File[]) => void;
}) {
  const { t, language } = useI18n();
  const peer = props.peer;
  const now = useNow(30_000);
  const drop = useFileDrop(props.onSendFiles);
  return (
    <div className={cx(peerStyles.peerItem, drop.active && styles.peerItemDropTarget)} {...drop.props}>
      <button type="button" className={peerStyles.peerItemMain} onClick={props.onOpen}>
        <StateDot tone={peer.online ? "good" : undefined} />
        <span className="peer-name">{peerDisplayName(peer)}</span>
        <span className="peer-address">{peer.tailscaleIPs[0] ?? ""}</span>
        {peer.online && (
          <span className="badges">
            {peer.shareeNode && <Badge tone="danger">{t("Shared in")}</Badge>}
            {peer.exitNode && <Badge tone="info">{t("Exit node")}</Badge>}
            {peer.expired && <Badge tone="danger">{t("Expired")}</Badge>}
            {!peer.expired &&
              peer.keyExpiry > 0n &&
              Number(peer.keyExpiry) * 1000 - now < 30 * 86400_000 && (
                <Badge>
                  {t("Expires {time}", {
                    time: formatRelativeTime(Number(peer.keyExpiry) * 1000, now, language),
                  })}
                </Badge>
              )}
            {peer.sshHostKeys.length > 0 && <Badge tone="good">SSH</Badge>}
          </span>
        )}
      </button>
      {props.onConnectSSH && (
        <OthersMenu className={styles.peerMenu} icon="more_horiz">
          <MenuItem icon="terminal" onSelect={props.onConnectSSH}>
            {t("Connect via SSH")}
          </MenuItem>
        </OthersMenu>
      )}
    </div>
  );
}

function TaildropZone(props: { onPick: () => void; onDrop: (files: File[]) => void }) {
  const { t } = useI18n();
  const drop = useFileDrop(props.onDrop);
  return (
    <button
      type="button"
      className={cx(styles.dropZone, drop.active && styles.dropZoneActive)}
      onClick={props.onPick}
      {...drop.props}
    >
      <Icon name="upload_file" size={18} />
      {t("Drop files here to send, or click to select")}
    </button>
  );
}

function PeerDetailBody(props: {
  endpoint: TailscaleEndpointStatus;
  peer: TailscalePeer;
  isSelf: boolean;
  onClose: () => void;
  onConnectSSH: () => void;
  onEditSSH: () => void;
  onPickFiles?: () => void;
  onDropFiles?: (files: File[]) => void;
}) {
  const api = useApi();
  const { t, language } = useI18n();
  const peer = props.peer;
  const now = useNow(30_000);
  const ipv4 = peer.tailscaleIPs.find((address) => !address.includes(":"));
  const ipv6 = peer.tailscaleIPs.find((address) => address.includes(":"));
  const sshAvailable = !props.isSelf && peerSSHAvailable(peer);
  const sshRemembered = loadSSHPrefs()[peer.stableID]?.remember ?? false;
  const interactiveAuth = props.isSelf && !props.endpoint.keyAuth;
  const reauthenticateSupported = useSupportsCapability("tailscaleReauthenticate");

  return (
    <>
      {props.isSelf && (props.endpoint.networkName !== "" || interactiveAuth) && (
        <>
          {props.endpoint.networkName !== "" && (
            <DetailSection title={t("Network")}>
              <DataLine label={t("Network")} value={props.endpoint.networkName} />
            </DetailSection>
          )}
          {interactiveAuth && (
            <div className="row-actions" style={{ marginTop: 10 }}>
              {reauthenticateSupported && (
                <Button
                  size="small"
                  onClick={() => {
                    void api.tailscaleReauthenticate(props.endpoint.endpointTag).catch(showError);
                    props.onClose();
                  }}
                >
                  <Icon name="key" size={13} />
                  {t("Reauthenticate")}
                </Button>
              )}
              <LogoutButton
                message={t("Log out from this Tailscale network?")}
                onLogout={() => {
                  void api.tailscaleLogout(props.endpoint.endpointTag).catch(showError);
                  props.onClose();
                }}
              />
            </div>
          )}
        </>
      )}

      <DetailSection title={t("Addresses")}>
        {peer.dnsName !== "" && (
          <DataLine label="MagicDNS" value={<CopyValue value={peer.dnsName.replace(/\.$/, "")} />} />
        )}
        <DataLine label={t("Hostname")} value={<CopyValue value={peer.hostName} />} />
        {ipv4 && <DataLine label="IPv4" value={<CopyValue value={ipv4} />} />}
        {ipv6 && <DataLine label="IPv6" value={<CopyValue value={ipv6} />} />}
      </DetailSection>

      {!props.isSelf && peer.online && (
        <PingSection
          run={(signal) => api.client.startTailscalePing(
            { endpointTag: props.endpoint.endpointTag, peerIP: peer.tailscaleIPs[0] ?? "" },
            { signal },
          )}
        />
      )}

      {props.onPickFiles && props.onDropFiles && (
        <>
          <div className="drawer-section">Taildrop</div>
          <TaildropZone onPick={props.onPickFiles} onDrop={props.onDropFiles} />
        </>
      )}

      <DetailSection title={t("Details")}>
        {peer.os !== "" && <DataLine label={t("OS")} value={peer.os} />}
        <DataLine
          label={t("Key expiry")}
          value={
            peer.expired
              ? t("Expired")
              : peer.keyExpiry > 0n
                ? formatRelativeTime(Number(peer.keyExpiry) * 1000, now, language)
                : t("Disabled")
          }
        />
        {!peer.online && peer.lastSeen > 0n && (
          <DataLine
            label={t("Last seen")}
            value={formatRelativeTime(Number(peer.lastSeen) * 1000, now, language)}
          />
        )}
        {peer.exitNodeOption && (
          <DataLine label={t("Exit node")} value={peer.exitNode ? t("Active") : t("Available")} />
        )}
        {peer.shareeNode && <DataLine label={t("Shared in")} value={t("Yes")} />}
      </DetailSection>
      {sshAvailable && (
        <div className="row-actions" style={{ marginTop: 14 }}>
          {sshRemembered && (
            <Button onClick={props.onEditSSH}>
              <Icon name="edit" size={13} />
              {t("Edit SSH Configuration")}
            </Button>
          )}
          <Button variant="primary" onClick={props.onConnectSSH}>
            <Icon name="terminal" size={13} />
            {t("Connect via SSH")}
          </Button>
        </div>
      )}
    </>
  );
}

function ExitNodePicker(props: {
  endpoint: TailscaleEndpointStatus;
  candidates: TailscalePeer[];
  onClose: () => void;
}) {
  const api = useApi();
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const current = props.endpoint.exitNode?.stableID ?? "";

  const select = (stableID: string) => {
    void api.setTailscaleExitNode(props.endpoint.endpointTag, stableID).catch(showError);
    props.onClose();
  };

  const query = search.trim().toLowerCase();
  const filtered = props.candidates.filter(
    (peer) =>
      query === "" ||
      peerDisplayName(peer).toLowerCase().includes(query) ||
      peer.hostName.toLowerCase().includes(query) ||
      peer.dnsName.toLowerCase().includes(query) ||
      peer.tailscaleIPs.some((address) => address.includes(query)),
  );

  return (
    <Dialog onClose={props.onClose}>
      <h3>{t("Exit node")}</h3>
      <Field label={t("Search")}>
        <input
          className="input"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </Field>
      <button type="button" className="peer-row" onClick={() => select("")}>
        <span className="peer-name">{t("Disabled")}</span>
        {current === "" && (
          <span className="badges">
            <Icon name="check" size={14} />
          </span>
        )}
      </button>
      {filtered.map((peer) => (
        <button type="button" className="peer-row" key={peer.stableID} onClick={() => select(peer.stableID)}>
          <StateDot tone={peer.online ? "good" : undefined} />
          <span className="peer-name">{peerDisplayName(peer)}</span>
          <span className="peer-address">{peer.tailscaleIPs[0] ?? ""}</span>
          {current === peer.stableID && (
            <span className="badges">
              <Icon name="check" size={14} />
            </span>
          )}
        </button>
      ))}
    </Dialog>
  );
}
