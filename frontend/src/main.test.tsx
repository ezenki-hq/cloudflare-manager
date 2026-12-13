// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { ManagerInterfaceRoot } from "./main";

afterEach(cleanup);

describe("manager entry point", () => {
  it("guides a direct browser visit without creating a wire", () => {
    const wireFactory = vi.fn();
    render(<ManagerInterfaceRoot embedded={false} wireFactory={wireFactory} />);
    expect(screen.getByRole("heading", { name: "Open Cloudflare Manager in Deploy Commander" })).toBeTruthy();
    expect(wireFactory).not.toHaveBeenCalled();
  });

  it("creates one wire for the embedded lifetime and ends it on teardown", async () => {
    const wire = { end: vi.fn() } as unknown as Wire;
    const wireFactory = vi.fn(() => wire);
    const view = render(<ManagerInterfaceRoot embedded wireFactory={wireFactory} />);
    await act(async () => {});
    expect(wireFactory).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(wire.end).toHaveBeenCalledTimes(1);
  });
});
