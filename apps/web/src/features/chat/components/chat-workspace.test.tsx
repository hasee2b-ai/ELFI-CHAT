// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatService } from "../types";
import { ChatWorkspace } from "./chat-workspace";

describe("chat workspace boundary", () => {
  afterEach(cleanup);
  it("keeps the composer honest without a generation service", () => {
    render(<ChatWorkspace resetVersion={0} />);
    expect(
      screen
        .getByRole("button", { name: "Send message" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen.queryByText("ELFI CHAT", { selector: ".message-label" }),
    ).toBeNull();
  });

  it("renders real service events from an isolated fixture and prevents duplicate submissions", async () => {
    const submit = vi.fn(
      async (_text: string, emit: Parameters<ChatService["submit"]>[1]) => {
        emit({
          type: "delta",
          messageId: "assistant-1",
          content: "**Answer**",
        });
        emit({ type: "completed", messageId: "assistant-1" });
      },
    );
    const service: ChatService = { submit };
    const view = render(<ChatWorkspace service={service} resetVersion={0} />);
    const textarea = screen.getByRole("textbox", { name: "Message ELFI CHAT" });
    fireEvent.change(textarea, { target: { value: "Question" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(screen.getByText("Answer")).toBeTruthy());
    expect(submit).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Question")).toBeTruthy();
    fireEvent.change(textarea, { target: { value: "Unsaved next question" } });
    view.rerender(<ChatWorkspace service={service} resetVersion={1} />);
    await waitFor(() => expect(screen.queryByText("Answer")).toBeNull());
    expect((textarea as HTMLTextAreaElement).value).toBe(
      "Unsaved next question",
    );
  });

  it("shows a recoverable failure state when a fixture service rejects", async () => {
    const service: ChatService = {
      submit: async () => {
        throw new Error("Sensitive upstream detail");
      },
    };
    render(<ChatWorkspace service={service} resetVersion={0} />);
    fireEvent.change(
      screen.getByRole("textbox", { name: "Message ELFI CHAT" }),
      {
        target: { value: "Question" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() =>
      expect(screen.getByText("Response unavailable")).toBeTruthy(),
    );
    expect(screen.queryByText("Sensitive upstream detail")).toBeNull();
  });

  it("preserves meaningful whitespace and sends only once while pending", async () => {
    let finish: (() => void) | undefined;
    const submit = vi.fn<ChatService["submit"]>(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    render(<ChatWorkspace service={{ submit }} resetVersion={0} />);
    fireEvent.change(
      screen.getByRole("textbox", { name: "Message ELFI CHAT" }),
      {
        target: { value: "  First line\nSecond line  " },
      },
    );
    const send = screen.getByRole("button", { name: "Send message" });
    fireEvent.click(send);
    fireEvent.click(send);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]?.[0]).toBe("  First line\nSecond line  ");
    await act(async () => finish?.());
  });
});
