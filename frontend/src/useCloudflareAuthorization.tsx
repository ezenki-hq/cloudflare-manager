import { useEffect, useMemo, useState } from "react";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { createSender, discoverExtensions, resolveExtension, type Sender } from "./extensions";
import type { OAuthAuthorization } from "./oauth";

export interface CloudflareAuthorizationExtension {
  manager_id: string;
  kind: string;
  url: string;
  metadata: unknown;
}

export interface CloudflareAuthorizationState {
  extensionLoad: "loading" | "ready" | "failed";
  extensionError: string | null;
  oauthExtensions: readonly CloudflareAuthorizationExtension[];
  senderExtensions: readonly CloudflareAuthorizationExtension[];
  oauthId: string;
  senderId: string;
  setOauthId(value: string): void;
  setSenderId(value: string): void;
  oauthValidated: boolean;
  senderValidated: boolean;
  oauth: OAuthAuthorization | null;
  sender: Sender | null;
  retryDiscovery(): void;
}

function preferredExtension(selection: string, preferred: string | undefined, rows: readonly CloudflareAuthorizationExtension[]): string {
  if (selection && rows.some((row) => row.manager_id === selection)) return selection;
  if (preferred && rows.some((row) => row.manager_id === preferred)) return preferred;
  return !preferred && rows.length === 1 ? rows[0].manager_id : "";
}

export function useCloudflareAuthorization(options: {
  wire: Wire;
  enabled: boolean;
  preferredOauthId?: string;
  preferredSenderId?: string;
  createOAuth(managerId: string): OAuthAuthorization | null;
}): CloudflareAuthorizationState {
  const { wire, enabled, preferredOauthId, preferredSenderId, createOAuth } = options;
  const [oauthSelection, setOauthSelection] = useState(preferredOauthId ?? "");
  const [senderSelection, setSenderSelection] = useState(preferredSenderId ?? "");
  const [oauthExtensions, setOauthExtensions] = useState<readonly CloudflareAuthorizationExtension[]>([]);
  const [senderExtensions, setSenderExtensions] = useState<readonly CloudflareAuthorizationExtension[]>([]);
  const [extensionLoad, setExtensionLoad] = useState<"loading" | "ready" | "failed">("loading");
  const [extensionError, setExtensionError] = useState<string | null>(null);
  const [oauthValidated, setOauthValidated] = useState(false), [senderValidated, setSenderValidated] = useState(false);
  const [retry, setRetry] = useState(0);
  const oauthId = useMemo(() => preferredExtension(oauthSelection, preferredOauthId, oauthExtensions), [oauthSelection, preferredOauthId, oauthExtensions]);
  const senderId = useMemo(() => preferredExtension(senderSelection, preferredSenderId, senderExtensions), [senderSelection, preferredSenderId, senderExtensions]);
  const oauth = useMemo(() => enabled && oauthValidated && oauthId ? createOAuth(oauthId) : null, [enabled, oauthValidated, oauthId, createOAuth]);
  const sender = useMemo(() => enabled && senderValidated && senderId ? createSender(wire, senderId) : null, [wire, enabled, senderValidated, senderId]);

  useEffect(() => {
    let active = true;
    if (!enabled) { setExtensionLoad("loading"); return () => { active = false; }; }
    setExtensionLoad("loading"); setExtensionError(null);
    void Promise.allSettled([discoverExtensions(wire, "oauth"), discoverExtensions(wire, "sender")]).then(([oauthResult, senderResult]) => {
      if (!active) return;
      if (oauthResult.status === "fulfilled") setOauthExtensions(oauthResult.value);
      if (senderResult.status === "fulfilled") setSenderExtensions(senderResult.value);
      if (oauthResult.status === "rejected" || senderResult.status === "rejected") {
        setExtensionLoad("failed");
        setExtensionError("Commander could not discover all required extensions. Check manager extension access and retry.");
      } else setExtensionLoad("ready");
    });
    return () => { active = false; };
  }, [wire, enabled, retry]);

  useEffect(() => {
    let active = true; setOauthValidated(false);
    if (!enabled || extensionLoad !== "ready" || !oauthId) return () => { active = false; };
    void resolveExtension(wire, "oauth", oauthId).then(() => active && setOauthValidated(true)).catch(() => active && setExtensionError("The selected Cloudflare OAuth extension is unavailable or has the wrong extension kind."));
    return () => { active = false; };
  }, [wire, enabled, extensionLoad, oauthId]);

  useEffect(() => {
    let active = true; setSenderValidated(false);
    if (!enabled || extensionLoad !== "ready" || !senderId) return () => { active = false; };
    void resolveExtension(wire, "sender", senderId).then(() => active && setSenderValidated(true)).catch(() => active && setExtensionError("The selected HTTP Sender is unavailable or has the wrong extension kind."));
    return () => { active = false; };
  }, [wire, enabled, extensionLoad, senderId]);

  return {
    extensionLoad, extensionError, oauthExtensions, senderExtensions, oauthId, senderId,
    setOauthId: setOauthSelection, setSenderId: setSenderSelection, oauthValidated, senderValidated, oauth, sender,
    retryDiscovery: () => setRetry((value) => value + 1),
  };
}
