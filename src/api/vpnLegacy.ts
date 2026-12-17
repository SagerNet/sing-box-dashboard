import { create, type MessageInitShape } from "@bufbuild/protobuf";
import type { Client } from "@connectrpc/connect";

import type { Translate } from "../app/i18n";
import {
  type OpenConnectBrowserRequest,
  type OpenConnectEndpointStatus,
  type OpenVPNChallenge,
  type OpenVPNEndpointStatus,
  type StartedService,
  type VPNAuthChallenge,
  VPNAuthChallengeSchema,
  type VPNAuthFormFieldSchema,
  VPNAuthFormSchema,
  type VPNBrowserRequestSchema,
  type VPNEndpointStatus,
  VPNEndpointStatusSchema,
} from "../gen/daemon/started_service_pb";
import type { VPNService } from "./vpn";

export function legacyVPN(client: Client<typeof StartedService>, t: Translate): VPNService {
  return {
    async subscribe({ signal, update }) {
      const controller = new AbortController();
      const options = { signal: AbortSignal.any([signal, controller.signal]) };
      let openConnect: VPNEndpointStatus[] | undefined;
      let openVPN: VPNEndpointStatus[] | undefined;
      const publish = () => {
        if (openConnect && openVPN) {
          const endpoints = [...openConnect, ...openVPN];
          update(() => ({ endpoints, loaded: true }));
        }
      };
      const receiveOpenConnect = async () => {
        for await (const message of client.subscribeOpenConnectStatus({}, options)) {
          openConnect = message.endpoints.map((endpoint) =>
            legacyEndpoint(endpoint, "openconnect", "OpenConnect", openConnectChallenge(endpoint, t)),
          );
          publish();
        }
      };
      const receiveOpenVPN = async () => {
        for await (const message of client.subscribeOpenVPNStatus({}, options)) {
          openVPN = message.endpoints.map((endpoint) =>
            legacyEndpoint(endpoint, "openvpn-client", "OpenVPN", openVPNChallenge(endpoint.challenge, t)),
          );
          publish();
        }
      };
      try {
        await Promise.race([receiveOpenConnect(), receiveOpenVPN()]);
      } finally {
        controller.abort();
      }
    },
    async submit({ endpointType, endpointTag }, challengeID, response) {
      if (endpointType === "openconnect") {
        await client.submitOpenConnectAuthResponse({ endpointTag, challengeID, response });
      } else if (response.case === "form") {
        const { username, password, secret } = response.value.values ?? {};
        await client.submitOpenVPNChallengeResponse({ endpointTag, challengeID, username, password, secret });
      }
    },
    async cancel({ endpointType, endpointTag }, challengeID) {
      if (endpointType === "openconnect") {
        await client.cancelOpenConnectAuthChallenge({ endpointTag, challengeID });
      } else {
        await client.cancelOpenVPNChallenge({ endpointTag, challengeID });
      }
    },
  };
}

function legacyEndpoint(
  source: OpenConnectEndpointStatus | OpenVPNEndpointStatus,
  endpointType: string,
  protocolName: string,
  authChallenge?: VPNAuthChallenge,
) {
  const { endpointTag, state, stateText, error } = source;
  const { $typeName, ...tunnelInfo } = source.tunnelInfo ?? {};
  return create(VPNEndpointStatusSchema, {
    endpointTag,
    endpointType,
    protocolName,
    state,
    stateText,
    error,
    tunnelInfo: source.tunnelInfo && tunnelInfo,
    authChallenge,
  });
}

function browserMode(request: OpenConnectBrowserRequest): MessageInitShape<typeof VPNBrowserRequestSchema>["mode"] {
  const { callbackURLPrefixes, finalURL, cookieNames, earlyCookieNames, headerNames } = request;
  if (callbackURLPrefixes.length) {
    return { case: "callback", value: { prefixes: callbackURLPrefixes } };
  }
  if (cookieNames.length) {
    return { case: "cookies", value: { finalURL, names: cookieNames, earlyNames: earlyCookieNames } };
  }
  // API 4 combined GlobalProtect's required and alternative response headers.
  if (
    headerNames.length === 3 &&
    headerNames[0].toLowerCase() === "saml-username" &&
    headerNames[1].toLowerCase() === "prelogin-cookie" &&
    headerNames[2].toLowerCase() === "portal-userauthcookie"
  ) {
    return { case: "headers", value: { required: headerNames.slice(0, 1), alternatives: headerNames.slice(1) } };
  }
  return { case: "headers", value: { required: headerNames } };
}

function openConnectChallenge({ endpointTag, authChallenge: source }: OpenConnectEndpointStatus, t: Translate) {
  if (!source) return;
  const { id, banner, message, error, challenge } = source;
  if (challenge.case === "browser") {
    const { url, cacheID } = challenge.value;
    const storageID = cacheID ? `${cacheID}:${endpointTag}` : endpointTag;
    return create(VPNAuthChallengeSchema, {
      id, banner, message, error,
      challenge: { case: "browser", value: { url, storageID, mode: browserMode(challenge.value) } },
    });
  }
  if (challenge.case === "form") {
    const fields = challenge.value.fields.map((field) => {
      if (field.label) return field;
      let label = field.name;
      if (field.name === "username") label = t("Username");
      if (field.name === "password") label = t("Password");
      if (field.name === "secret") label = t("Response");
      return { ...field, label };
    });
    return create(VPNAuthChallengeSchema, {
      id, banner, message, error,
      challenge: { case: "form", value: { fields } },
    });
  }
  return create(VPNAuthChallengeSchema, { id, banner, message, error, challenge });
}

function openVPNChallenge(source: OpenVPNChallenge | undefined, t: Translate) {
  if (!source) return;
  const challenge = create(VPNAuthChallengeSchema, {
    id: source.id,
    message: source.message,
    username: source.kind === "secret" ? source.username : "",
    error: source.previousError,
    deadline: source.deadline,
  });
  if (source.kind === "open-url") {
    challenge.challenge = { case: "openURL", value: source.url };
  } else if (source.kind === "credentials" || source.kind === "secret") {
    const fields: MessageInitShape<typeof VPNAuthFormFieldSchema>[] = [];
    if (source.kind === "credentials") {
      fields.push(
        { name: "username", submissionKey: "username", kind: "text", label: t("Username"), value: source.username },
        { name: "password", submissionKey: "password", kind: "password", label: t("Password") },
      );
    }
    if (source.kind === "secret" || source.secretMessage) {
      fields.push({
        name: "secret",
        submissionKey: "secret",
        kind: source.echo ? "text" : "password",
        label: source.secretMessage || t("Response"),
      });
    }
    challenge.challenge = { case: "form", value: create(VPNAuthFormSchema, { fields }) };
  }
  return challenge;
}
