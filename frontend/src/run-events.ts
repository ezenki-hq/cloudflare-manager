import { createRunEventSource, type RunEventSource } from "@ezenki/deploy-commander-manager-sdk-core";
import { RPC, createWire, type Wire } from "@ezenki/deploy-commander-installer-interface";

const sources = new WeakMap<Wire, RunEventSource>();
export function createRunAwareWire(send: Parameters<typeof createWire>[0]): Wire {
  let wire: Wire;
  const source = createRunEventSource(async (runId) => (await RPC.SetupCheckedRPCCaller(wire).getRun(runId)).run);
  wire = createWire(send, (event) => { void source.receive(event); });
  sources.set(wire, source);
  return wire;
}
export function runEventSource(wire: Wire): RunEventSource | undefined { return sources.get(wire); }
