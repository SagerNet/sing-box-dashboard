import { useEffect } from "react";

import { formatRelativeTime, VPN_STATE_TONES } from "../api/format";
import { useStream } from "../api/stream";
import { useApi, useNow } from "../app/context";
import { showError } from "../app/errorStore";
import { useI18n } from "../app/i18n";
import { StreamStates } from "../components/StreamBanner";
import { CopyValue, DataLine, StateDot } from "../components/ui";
import type { VPNTunnelInfo } from "../gen/daemon/started_service_pb";
import { NetBirdView } from "./NetBirdView";
import { ToolsPageHeader, vpnEndpointTitle } from "./ToolsView";
import { VPNAuthView } from "./VPNAuthView";
import styles from "./VPNView.module.css";

export function VPNToolbarTitle({ tag }: { tag: string }) {
  const api = useApi();
  const { endpoints } = useStream(api.vpn).data;
  const endpoint = endpoints.find((item) => item.endpointTag === tag);
  return endpoint ? vpnEndpointTitle(endpoint, endpoints) : tag;
}

export function VPNView({ tag }: { tag: string }) {
  const api = useApi();
  const { t } = useI18n();
  const status = useStream(api.vpn);
  const { endpoints, loaded } = status.data;
  const endpoint = endpoints.find((item) => item.endpointTag === tag);

  const error = endpoint?.authChallenge ? "" : endpoint?.error;
  useEffect(() => {
    if (error) {
      showError(error);
    }
  }, [error]);

  const title = endpoint ? vpnEndpointTitle(endpoint, endpoints) : tag;
  if (endpoint?.endpointType === "netbird") {
    return <NetBirdView key={tag} tag={tag} title={title} />;
  }

  return (
    <div className="page">
      <ToolsPageHeader title={title} />
      <StreamStates
        snapshot={status}
        loaded={loaded}
        empty={!endpoint}
        emptyIcon="route"
        emptyMessage={t("Endpoint not found")}
      />
      {endpoint && (
        <div className="settings-stack">
          <div>
            <div className="list-section-title">{t("Status")}</div>
            <div className="detail-card">
              <DataLine
                label={t("State")}
                value={
                  <span className={styles.stateValue}>
                    <StateDot tone={VPN_STATE_TONES[endpoint.state] ?? "neutral"} />
                    {endpoint.stateText}
                  </span>
                }
              />
              {endpoint.lastError && (
                <DataLine label={t("Last error")} value={<CopyValue value={endpoint.lastError} />} />
              )}
              {endpoint.tunnelInfo && <TunnelDetails info={endpoint.tunnelInfo} />}
            </div>
          </div>
          {endpoint.authChallenge && (
            <VPNAuthView
              key={`${endpoint.endpointTag}:${endpoint.authChallenge.id}`}
              endpoint={endpoint}
              challenge={endpoint.authChallenge}
            />
          )}
        </div>
      )}
    </div>
  );
}

function TunnelDetails({ info }: { info: VPNTunnelInfo }) {
  const { t, language } = useI18n();
  const now = useNow(30_000);
  const ipv4 = info.ipv4.filter(Boolean).join(", ");
  const ipv6 = info.ipv6.filter(Boolean).join(", ");
  const dns = info.dns.filter(Boolean).join(", ");
  return (
    <>
      {info.server && <DataLine label={t("Server")} value={info.server} mono />}
      {info.flavor && <DataLine label={t("Flavor")} value={info.flavor} mono />}
      {info.transport && <DataLine label={t("Transport")} value={info.transport} mono />}
      {info.network && <DataLine label={t("Network")} value={info.network} mono />}
      {info.cipher && <DataLine label={t("Cipher")} value={info.cipher} mono />}
      {info.authMethod && <DataLine label={t("Authentication")} value={info.authMethod} mono />}
      {info.localAddress && <DataLine label={t("Local")} value={info.localAddress} mono />}
      {info.remoteAddress && <DataLine label={t("Remote")} value={info.remoteAddress} mono />}
      {ipv4 && <DataLine label={t("IPv4")} value={ipv4} mono />}
      {ipv6 && <DataLine label={t("IPv6")} value={ipv6} mono />}
      {dns && <DataLine label={t("DNS")} value={dns} mono />}
      {info.mtu > 0 && <DataLine label={t("MTU")} value={String(info.mtu)} mono />}
      {info.connectedSince > 0n && (
        <DataLine
          label={t("Connected")}
          value={formatRelativeTime(Number(info.connectedSince) * 1000, now, language)}
        />
      )}
    </>
  );
}
