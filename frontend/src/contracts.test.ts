import { describe, expect, it } from "vitest";
import {
  isBareHostname,
  parseManagerRequest,
  parseS3ConnectOptions,
  parseS3Connection,
} from "./contracts";

const validConnection = {
  endpoint: "https://account-id.r2.cloudflarestorage.com",
  region: "auto",
  bucket: "application-assets",
  accessKeyId: "access-key",
  secretAccessKey: "secret-key",
  forcePathStyle: true,
} as const;

describe("manager request contract", () => {
  it("accepts a JSON action envelope", () => {
    expect(parseManagerRequest({ action: "connect", resource: "r1", metadata: {} })).toEqual({
      action: "connect",
      resource: "r1",
      metadata: {},
    });
  });

  it.each([
    null,
    [],
    { action: "connect", resource: " r1 ", metadata: {} },
    { action: "connect", resource: "r1", metadata: {}, managerId: "other" },
    { action: "", resource: "r1", metadata: {} },
    { action: "connect", resource: "r1", metadata: null },
  ])("rejects invalid envelope %j", (value) => {
    expect(() => parseManagerRequest(value)).toThrow();
  });

  it("rejects identity fields inherited from a prototype", () => {
    const inherited = Object.create({ action: "connect", resource: "r1", metadata: {} });
    expect(() => parseManagerRequest(inherited)).toThrow();

    const jsonRecord = Object.create(null);
    jsonRecord.action = "connect";
    jsonRecord.resource = "r1";
    jsonRecord.metadata = {};
    expect(parseManagerRequest(jsonRecord)).toMatchObject({ action: "connect", resource: "r1" });
  });
});

describe("S3 connect options", () => {
  it("defaults the optional CDN requirement", () => {
    expect(parseS3ConnectOptions({ access: "read-only" })).toEqual({
      access: "read-only",
      cdnRequired: false,
    });
  });

  it("keeps an explicit CDN requirement", () => {
    expect(parseS3ConnectOptions({ access: "read-write", cdnRequired: true }).cdnRequired).toBe(true);
  });

  it.each([null, {}, { access: "admin" }, { access: "read-only", cdnRequired: 1 }, { access: "read-only", managerId: "other" }])(
    "rejects invalid S3 request options %j",
    (value) => expect(() => parseS3ConnectOptions(value)).toThrow(),
  );

  it("requires own JSON fields", () => {
    const inheritedAccess = Object.create({ access: "read-write" });
    expect(() => parseS3ConnectOptions(inheritedAccess)).toThrow();

    const inheritedCdn = Object.create({ cdnRequired: true });
    inheritedCdn.access = "read-only";
    expect(() => parseS3ConnectOptions(inheritedCdn)).toThrow();
  });
});

describe("S3 connection schema", () => {
  it("accepts the standard connection shape", () => {
    expect(parseS3Connection(validConnection)).toEqual(validConnection);
  });

  it("accepts the optional temporary credential", () => {
    expect(parseS3Connection({ ...validConnection, sessionToken: "temporary" }).sessionToken).toBe("temporary");
  });

  it.each([
    {},
    { ...validConnection, cdnDomain: "https://assets.example.com/a" },
    { ...validConnection, sessionToken: "" },
    { ...validConnection, accessKeyId: "" },
    { ...validConnection, forcePathStyle: "true" },
    { ...validConnection, extra: "unexpected" },
    { ...validConnection, endpoint: "https://user:pass@example.com" },
    { ...validConnection, endpoint: "https://example.com/path" },
  ])("rejects invalid S3 connection %j", (value) => {
    expect(() => parseS3Connection(value)).toThrow();
  });

  it("accepts bare hostnames and rejects URL syntax", () => {
    expect(isBareHostname("assets.example.com")).toBe(true);
    expect(isBareHostname("https://assets.example.com/path")).toBe(false);
    expect(isBareHostname("127.0.0.1")).toBe(false);
  });
});
