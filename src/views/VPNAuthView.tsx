import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import { isHttpUrl } from "../api/format";
import type { VPNResponse } from "../api/vpn";
import { useApi, useNow } from "../app/context";
import { useDesktopHost, type DesktopHost, type DesktopVPNBrowserRequest } from "../app/desktop";
import { showError } from "../app/errorStore";
import { useI18n } from "../app/i18n";
import { Button, Card, CopyValue, DataLine, Dialog, QRCode, Spinner } from "../components/ui";
import type { VPNAuthChallenge, VPNAuthForm, VPNEndpointStatus } from "../gen/daemon/started_service_pb";
import { cx } from "../lib/cx";
import styles from "./VPNAuthView.module.css";

export function VPNAuthView({ endpoint, challenge }: {
  endpoint: VPNEndpointStatus;
  challenge: VPNAuthChallenge;
}) {
  const api = useApi();
  const { t } = useI18n();
  const desktop = useDesktopHost();
  const [phase, setPhase] = useState<"idle" | "submitting" | "submitted" | "canceling">("idle");
  const request = challenge.challenge;
  const deadline = Number(challenge.deadline) * 1000;
  const now = useNow();
  const disabled = phase !== "idle" || (deadline > 0 && deadline <= now);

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

  const cancel = async () => {
    setPhase("canceling");
    try {
      await api.cancelVPNAuthChallenge(endpoint, challenge.id);
    } catch (error) {
      setPhase("idle");
      showError(error);
    }
  };

  const cancelButton = (
    <Button onClick={() => void cancel()} disabled={phase === "submitting" || phase === "canceling"}>
      {t("Cancel")}
    </Button>
  );

  let content: ReactNode;
  if (phase === "submitted" || !request.case) {
    content = (
      <>
        <div className={styles.verifying} role="status">
          <Spinner />
          {t("Verifying")}
        </div>
        <div className={styles.actions}>{cancelButton}</div>
      </>
    );
  } else if (request.case === "form") {
    content = (
      <AuthForm form={request.value} disabled={disabled} submitting={phase === "submitting"} onSubmit={submit}>
        {cancelButton}
      </AuthForm>
    );
  } else if (request.case === "openURL") {
    content = (
      <div className={styles.actions}>
        {!disabled && <AuthURLActions url={request.value} />}
        {cancelButton}
      </div>
    );
  } else {
    const { storageID, url, mode } = request.value;
    content = (
      <>
        {!desktop && <p className={styles.message}>{t("Browser SSO requires the native desktop application")}</p>}
        <div className={styles.actions}>
          {desktop && mode.case && phase !== "canceling" && (
            <BrowserButton
              browser={desktop.vpnBrowser}
              request={{ storageID, url, mode, protocolName: endpoint.protocolName }}
              disabled={disabled}
              submitting={phase === "submitting"}
              onSubmit={submit}
            />
          )}
          {cancelButton}
        </div>
      </>
    );
  }
  return (
    <div>
      <div className="list-section-title">{t("Authentication")}</div>
      <Card className={styles.authCard}>
        {challenge.banner && <div className={styles.quoteBanner}>{challenge.banner}</div>}
        {challenge.message && <p className={styles.message}>{challenge.message}</p>}
        {challenge.username && <DataLine label={t("Username")} value={challenge.username} />}
        {deadline > 0 && <Deadline deadline={deadline} now={now} />}
        {content}
      </Card>
    </div>
  );
}

interface SubmitProps {
  disabled: boolean;
  submitting: boolean;
  onSubmit(response: VPNResponse): void;
}

function AuthForm({ form, disabled, submitting, onSubmit, children }: SubmitProps & {
  form: VPNAuthForm;
  children: ReactNode;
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
          {submitting && <Spinner />}
          {form.fields.length > 0 ? t("Submit") : t("Continue")}
        </Button>
        {children}
      </div>
    </form>
  );
}

function BrowserButton({ browser, request, disabled, submitting, onSubmit }: SubmitProps & {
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
      {(opening || submitting) && <Spinner />}
      {t("Continue")}
    </Button>
  );
}

function AuthURLActions({ url }: { url: string }) {
  const { t } = useI18n();
  const [qrOpen, setQROpen] = useState(false);
  return (
    <>
      {isHttpUrl(url) && (
        <Button href={url} target="_blank" rel="noreferrer">
          {t("Open auth URL")}
        </Button>
      )}
      <Button onClick={() => setQROpen(true)}>{t("Show auth URL QR code")}</Button>
      {qrOpen && (
        <Dialog onClose={() => setQROpen(false)}>
          <h3>{t("Auth URL")}</h3>
          <QRCode value={url} />
          <CopyValue value={url} className={styles.qrCopy} />
        </Dialog>
      )}
    </>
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

function Deadline({ deadline, now }: { deadline: number; now: number }) {
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  const value = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return <div className={cx(styles.deadline, seconds === 0 && styles.expired)}>{value}</div>;
}
