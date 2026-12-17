import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import { formatRelativeTime, isHttpUrl, pad2 } from "../api/format";
import type { VPNResponse } from "../api/vpn";
import { useApi, useNow } from "../app/context";
import { useDesktopHost, type DesktopHost, type DesktopVPNBrowserRequest } from "../app/desktop";
import { showError } from "../app/errorStore";
import { useI18n } from "../app/i18n";
import { Icon } from "../components/Icon";
import { Button, Card, CopyValue, DataLine, Dialog, IconButton, QRCode, Spinner } from "../components/ui";
import type { VPNAuthChallenge, VPNAuthForm, VPNAuthURL, VPNEndpointStatus } from "../gen/daemon/started_service_pb";
import styles from "./VPNAuthView.module.css";

export function VPNAuthView({ endpoint, challenge }: {
  endpoint: VPNEndpointStatus;
  challenge: VPNAuthChallenge;
}) {
  const api = useApi();
  const { t } = useI18n();
  const desktop = useDesktopHost();
  const [phase, setPhase] = useState<"idle" | "submitting" | "submitted">("idle");
  const request = challenge.challenge;
  const now = useNow();
  const deadline = Number(challenge.deadline) * 1000;
  const remaining = Math.ceil((deadline - now) / 1000);
  const disabled = phase !== "idle";

  useEffect(() => {
    if (challenge.error) showError(challenge.error);
  }, [challenge.error]);

  const submit = async (response: VPNResponse) => {
    setPhase("submitting");
    try {
      await api.submitVPNAuthResponse(endpoint, challenge.id, response);
      setPhase("submitted");
    } catch (error) {
      setPhase("idle");
      showError(error);
    }
  };

  let content: ReactNode;
  if (deadline > 0 && remaining <= 0) {
    content = <div className="hint">{t("Expired")}</div>;
  } else if (request.case === "links") {
    const { urls, canRequestDeviceCode } = request.value;
    content = (urls.length > 0 || canRequestDeviceCode) && (
      <div className={styles.links}>
        {urls.map((link) => (
          <AuthLink key={`${link.local}:${link.url}`} link={link} now={now} />
        ))}
        {canRequestDeviceCode && (
          <DeviceCodeRequest endpointTag={endpoint.endpointTag} challengeID={challenge.id} />
        )}
      </div>
    );
  } else if (phase === "submitted") {
    content = (
      <div className={styles.verifying} role="status">
        <Spinner />
        {t("Verifying")}
      </div>
    );
  } else if (request.case === "form") {
    content = <AuthForm form={request.value} disabled={disabled} onSubmit={submit} />;
  } else if (request.case === "browser") {
    const { storageID, url, mode } = request.value;
    content = !desktop ? (
      <p className={styles.message}>{t("Browser SSO requires the native desktop application")}</p>
    ) : mode.case && (
      <div className={styles.actions}>
        <BrowserButton
          browser={desktop.vpnBrowser}
          request={{ storageID, url, mode, protocolName: endpoint.protocolName }}
          disabled={disabled}
          onSubmit={submit}
        />
      </div>
    );
  }
  if (!content && !challenge.banner && !challenge.message && !challenge.username && remaining <= 0) return null;
  return (
    <div>
      <div className="list-section-title">{t("Authentication")}</div>
      <Card className={styles.authCard}>
        {challenge.banner && <div className={styles.quoteBanner}>{challenge.banner}</div>}
        {challenge.message && <p className={styles.message}>{challenge.message}</p>}
        {challenge.username && <DataLine label={t("Username")} value={challenge.username} />}
        {remaining > 0 && (
          <div className={styles.deadline}>{Math.floor(remaining / 60)}:{pad2(remaining % 60)}</div>
        )}
        {content}
      </Card>
    </div>
  );
}

function AuthLink({ link, now }: { link: VPNAuthURL; now: number }) {
  const api = useApi();
  const { t, language } = useI18n();
  const [qrOpen, setQROpen] = useState(false);
  const { url, local, code } = link;
  const deadline = Number(link.deadline) * 1000;
  if (deadline > 0 && deadline <= now) return <div className="hint">{t("Expired")}</div>;
  const codeLine = code && <DataLine label={t("Code")} value={<CopyValue value={code} />} mono />;
  return (
    <div>
      {local && <div className="hint">{t("Open the login page on the device running sing-box.")}</div>}
      {codeLine}
      {deadline > 0 && (
        <div className="hint">{t("Expires {time}", { time: formatRelativeTime(deadline, now, language) })}</div>
      )}
      <div className={styles.linkActions}>
        <CopyValue value={url} className={styles.address} />
        {(!local || api.isLocal) && isHttpUrl(url) && (
          <Button href={url} target="_blank" rel="noreferrer">
            {t("Open auth URL")}
          </Button>
        )}
        {!local && (
          <IconButton title={t("Show auth URL QR code")} onClick={() => setQROpen(true)}>
            <Icon name="qr_code" />
          </IconButton>
        )}
      </div>
      {qrOpen && (
        <Dialog onClose={() => setQROpen(false)}>
          <h3>{t("Auth URL")}</h3>
          <QRCode value={url} />
          {codeLine}
          <CopyValue value={url} className={styles.qrCopy} />
        </Dialog>
      )}
    </div>
  );
}

function DeviceCodeRequest({ endpointTag, challengeID }: { endpointTag: string; challengeID: string }) {
  const api = useApi();
  const { t } = useI18n();
  const [requesting, setRequesting] = useState(false);

  const request = async () => {
    setRequesting(true);
    try {
      await api.client.requestVPNDeviceCode({ endpointTag, challengeID });
    } catch (error) {
      showError(error);
    } finally {
      setRequesting(false);
    }
  };

  return (
    <Button onClick={() => void request()} disabled={requesting}>
      {requesting && <Spinner />}
      {t("Request device code")}
    </Button>
  );
}

interface SubmitProps {
  disabled: boolean;
  onSubmit(response: VPNResponse): void;
}

function AuthForm({ form, disabled, onSubmit }: SubmitProps & {
  form: VPNAuthForm;
}) {
  const { t } = useI18n();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(form.fields.map(({ submissionKey }) => [
      submissionKey, String(data.get(submissionKey)),
    ]));
    onSubmit({ case: "form", value: { values } });
  };
  return (
    <form className={styles.authForm} onSubmit={submit}>
      <AuthFields form={form} disabled={disabled} />
      <div className={styles.actions}>
        <Button variant="primary" type="submit" disabled={disabled}>
          {disabled && <Spinner />}
          {form.fields.length > 0 ? t("Submit") : t("Continue")}
        </Button>
      </div>
    </form>
  );
}

function BrowserButton({ browser, request, disabled, onSubmit }: SubmitProps & {
  browser: DesktopHost["vpnBrowser"];
  request: DesktopVPNBrowserRequest;
}) {
  const { t } = useI18n();
  const session = useRef<string | null>(null);
  const [opening, setOpening] = useState(false);
  useEffect(() => () => {
    if (session.current) {
      browser.cancel(session.current);
      session.current = null;
    }
  }, [browser]);

  const open = async () => {
    const id = crypto.randomUUID();
    session.current = id;
    setOpening(true);
    try {
      const result = await browser.authenticate(id, request);
      if (session.current === id && result) onSubmit({ case: "browser", value: result });
    } catch (error) {
      showError(error);
    } finally {
      session.current = null;
      setOpening(false);
    }
  };

  return (
    <Button variant="primary" onClick={() => void open()} disabled={disabled || opening}>
      {(opening || disabled) && <Spinner />}
      {t("Continue")}
    </Button>
  );
}

function AuthFields({ form, disabled }: { form: VPNAuthForm; disabled: boolean }) {
  const idPrefix = useId();
  const firstEmpty = form.fields.findIndex((field) => !field.value);
  return form.fields.map((field, index) => {
    const attrs = {
      id: `${idPrefix}-${index}`,
      name: field.submissionKey,
      defaultValue: field.value,
      autoFocus: index === firstEmpty,
      disabled,
    };
    return (
      <div className="field" key={field.submissionKey}>
        <label htmlFor={attrs.id}>{field.label}</label>
        {field.kind === "select" ? (
          <select className="select" {...attrs}>
            {field.options.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        ) : (
          <input className="input" type={field.kind === "password" ? "password" : "text"} autoComplete="off" {...attrs} />
        )}
      </div>
    );
  });
}
