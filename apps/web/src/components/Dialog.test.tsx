import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "./Dialog";

afterEach(cleanup);

describe("accessible Dialog", () => {
  it("focuses its contents, traps Tab, and closes on Escape", () => {
    const onClose = vi.fn();
    render(<><button type="button">Opener</button><Dialog labelledBy="dialog-heading" onClose={onClose}><h2 id="dialog-heading">Confirm action</h2><button type="button">First action</button><button type="button">Last action</button></Dialog></>);
    const first = screen.getByRole("button", { name: "First action" });
    const last = screen.getByRole("button", { name: "Last action" });
    expect(document.activeElement).toBe(first);
    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
