import { create, type MessageInitShape } from "@bufbuild/protobuf";
import type { Client } from "@connectrpc/connect";

import {
  type StartedService,
  type VPNAuthChallenge,
  VPNAuthLinksSchema,
  type VPNAuthResponseSubmissionSchema,
  type VPNEndpointStatus,
} from "../gen/daemon/started_service_pb";
import type { StreamContext } from "./stream";

export interface VPNData {
  endpoints: VPNEndpointStatus[];
  loaded: boolean;
}

export type VPNResponse = NonNullable<MessageInitShape<typeof VPNAuthResponseSubmissionSchema>["response"]>;

export interface VPNService {
  subscribe(context: StreamContext<VPNData>): Promise<void>;
  submit(endpoint: VPNEndpointStatus, challengeID: string, response: VPNResponse): Promise<void>;
}

export function openURLChallenge(url: string): VPNAuthChallenge["challenge"] {
  return { case: "links", value: create(VPNAuthLinksSchema, { urls: [{ url }] }) };
}

export function unifiedVPN(client: Client<typeof StartedService>): VPNService {
  return {
    async subscribe({ signal, update }) {
      for await (const { endpoints } of client.subscribeVPNStatus({}, { signal })) {
        for (const { authChallenge } of endpoints) {
          if (authChallenge?.openURL && !authChallenge.challenge.case) {
            authChallenge.challenge = openURLChallenge(authChallenge.openURL);
          }
        }
        update(() => ({ endpoints, loaded: true }));
      }
    },
    async submit({ endpointTag }, challengeID, response) {
      await client.submitVPNAuthResponse({ endpointTag, challengeID, response });
    },
  };
}
