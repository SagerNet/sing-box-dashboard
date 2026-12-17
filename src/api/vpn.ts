import type { MessageInitShape } from "@bufbuild/protobuf";
import type { Client } from "@connectrpc/connect";

import type { StartedService, VPNAuthResponseSubmissionSchema, VPNEndpointStatus } from "../gen/daemon/started_service_pb";
import type { StreamContext } from "./stream";

export interface VPNData {
  endpoints: VPNEndpointStatus[];
  loaded: boolean;
}

export type VPNResponse = NonNullable<MessageInitShape<typeof VPNAuthResponseSubmissionSchema>["response"]>;

export interface VPNService {
  subscribe(context: StreamContext<VPNData>): Promise<void>;
  submit(endpoint: VPNEndpointStatus, challengeID: string, response: VPNResponse): Promise<void>;
  cancel(endpoint: VPNEndpointStatus, challengeID: string): Promise<void>;
}

export function unifiedVPN(client: Client<typeof StartedService>): VPNService {
  return {
    async subscribe({ signal, update }) {
      for await (const { endpoints } of client.subscribeVPNStatus({}, { signal })) {
        update(() => ({ endpoints, loaded: true }));
      }
    },
    async submit({ endpointTag }, challengeID, response) {
      await client.submitVPNAuthResponse({ endpointTag, challengeID, response });
    },
    async cancel({ endpointTag }, challengeID) {
      await client.cancelVPNAuthChallenge({ endpointTag, challengeID });
    },
  };
}
