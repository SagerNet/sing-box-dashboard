import { useState } from "react";

import { useStreamingAction } from "../app/hooks";
import { useI18n, type Translate } from "../app/i18n";
import { Icon } from "../components/Icon";
import { Button, DataLine, DetailSection, Dialog, IconButton, Sparkline } from "../components/ui";
import type { NetBirdPingResponse, TailscalePingResponse } from "../gen/daemon/started_service_pb";

export function LogoutButton(props: { message: string; onLogout: () => void }) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <Button variant="danger" size="small" onClick={() => setConfirming(true)}>
        <Icon name="logout" size={13} />
        {t("Log out")}
      </Button>
      {confirming && (
        <Dialog onClose={() => setConfirming(false)}>
          <h3>{t("Log out")}</h3>
          <div className="dialog-message">{props.message}</div>
          <div className="row-actions dialog-actions">
            <Button onClick={() => setConfirming(false)}>{t("Cancel")}</Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirming(false);
                props.onLogout();
              }}
            >
              {t("Log out")}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

type PingResponse = NetBirdPingResponse | TailscalePingResponse;

type NetBirdConnection = Pick<NetBirdPingResponse, "isDirect" | "endpoint" | "relayServer">;

function pingLabel(connection: NetBirdConnection | TailscalePingResponse, t: Translate) {
  if (connection.isDirect) return t("Direct connection");
  if ("relayServer" in connection) return t("Relayed connection");
  return connection.peerRelay ? t("Peer relay connection") : t("DERP-relayed connection");
}

export function PingSection(props: {
  connection?: NetBirdConnection;
  run: (signal: AbortSignal) => AsyncIterable<PingResponse>;
}) {
  const { t } = useI18n();
  const [history, setHistory] = useState<number[]>([]);
  const [latest, setLatest] = useState<PingResponse | null>(null);
  const { running, error, reportError, start: startAction, stop } = useStreamingAction();
  const connection = props.connection ?? latest;

  const start = () =>
    startAction(async (signal) => {
      setHistory([]);
      setLatest(null);
      for await (const response of props.run(signal)) {
        reportError(response.error);
        if (response.error !== "") {
          continue;
        }
        setLatest(response);
        setHistory((current) => {
          const next = current.concat(response.latencyMs);
          return next.length > 30 ? next.slice(next.length - 30) : next;
        });
      }
    });

  return (
    <DetailSection
      title={t("Ping")}
      accessory={
        <IconButton
          title={running ? t("Stop") : t("Start")}
          onClick={() => (running ? stop() : start())}
        >
          <Icon name={running ? "stop" : "play_arrow"} size={13} />
        </IconButton>
      }
    >
      {error !== "" && <div className="hint" style={{ color: "var(--danger)", padding: "9px 0" }}>{error}</div>}
      {connection && (
        <>
          <DataLine
            label={pingLabel(connection, t)}
            value={latest && `${latest.latencyMs.toFixed(1)} ms`}
          />
          {connection.isDirect && connection.endpoint && (
            <DataLine label={t("Endpoint")} value={connection.endpoint} />
          )}
          {!connection.isDirect && "relayServer" in connection && connection.relayServer && (
            <DataLine label={t("Relay server")} value={connection.relayServer} />
          )}
          {!connection.isDirect && "peerRelay" in connection && (
            connection.peerRelay
              ? <DataLine label={t("Peer relay")} value={connection.peerRelay} />
              : connection.derpRegionCode && <DataLine label={t("DERP region")} value={connection.derpRegionCode} />
          )}
        </>
      )}
      {latest && (
        <div style={{ margin: "6px 0 8px" }}>
          <Sparkline
            data={history}
            color={latest.isDirect ? "var(--good)" : "var(--info)"}
            height={56}
          />
        </div>
      )}
      {!connection && !error && (
        <div className="hint" style={{ padding: "9px 0" }}>{running ? t("Connecting...") : t("No data")}</div>
      )}
    </DetailSection>
  );
}
