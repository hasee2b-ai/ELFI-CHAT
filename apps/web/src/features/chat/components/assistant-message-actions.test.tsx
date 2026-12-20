// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../types";
import { AssistantMessageActions } from "./assistant-message-actions";
import { MessageTranscript } from "./message-transcript";

const markdown = [
  "## Réponse",
  "",
  "- [Documentation](https://example.com)",
  "- Garder les espaces.  ",
  "  Deuxième ligne.",
  "",
  "| A | B |",
  "|---|---|",
  "| 1 | 2 |",
  "",
  "```ts",
  "const a = 1;",
  "```",
  "",
  "```py",
  "print(1)",
  "```",
  "",
].join("\n");

const clipboard = (
  value: { writeText: (text: string) => Promise<void> } | undefined,
) => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value,
  });
};

const copyResponse = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Copy response" }));
  });

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "clipboard");
  vi.useRealTimers();
});

describe("assistant response clipboard", () => {
  it("copies the exact canonical Markdown and clears confirmation after two seconds", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(async () => {});
    clipboard({ writeText });
    render(<AssistantMessageActions content={markdown} />);
    await copyResponse();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(markdown);
    expect(screen.getByRole("status").textContent).toBe("Copied");
    act(() => vi.advanceTimersByTime(1999));
    expect(screen.getByRole("status").textContent).toBe("Copied");
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("reports unavailable access and permission rejection, and supports retry", async () => {
    render(<AssistantMessageActions content="Answer" />);
    clipboard(undefined);
    await copyResponse();
    expect(screen.getByRole("status").textContent).toBe(
      "Copy failed. Try again.",
    );
    const writeText = vi
      .fn(async () => {})
      .mockRejectedValueOnce(new Error("Denied"));
    clipboard({ writeText });
    await copyResponse();
    expect(screen.getByRole("status").textContent).toBe(
      "Copy failed. Try again.",
    );
    await copyResponse();
    expect(screen.getByRole("status").textContent).toBe("Copied");
  });

  it("cleans up feedback timers when switching conversations", async () => {
    vi.useFakeTimers();
    clipboard({ writeText: vi.fn(async () => {}) });
    const { rerender } = render(
      <MessageTranscript
        messages={[
          {
            id: "first",
            role: "assistant",
            content: "First answer",
            status: "completed",
          },
        ]}
      />,
    );
    await copyResponse();
    expect(vi.getTimerCount()).toBe(1);
    rerender(
      <MessageTranscript
        messages={[
          {
            id: "second",
            role: "assistant",
            content: "Second answer",
            status: "completed",
          },
        ]}
      />,
    );
    expect(screen.getByRole("status").textContent).toBe("");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores a write that resolves after unmount", async () => {
    vi.useFakeTimers();
    const result = Promise.withResolvers<void>();
    clipboard({ writeText: () => result.promise });
    const { unmount } = render(<AssistantMessageActions content="Answer" />);
    await copyResponse();
    expect(screen.getByRole("status").textContent).toBe("");
    unmount();
    await act(async () => result.resolve());
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps feedback independent and excludes partial-response metadata", async () => {
    const writeText = vi.fn(async () => {});
    clipboard({ writeText });
    const messages: ChatMessage[] = [
      {
        id: "complete",
        role: "assistant",
        content: markdown,
        status: "completed",
      },
      {
        id: "stop",
        role: "assistant",
        content: "Partial answer",
        status: "interrupted",
      },
      {
        id: "failed",
        role: "assistant",
        content: "Saved text",
        status: "failed",
        errorReason: "Safe error",
        usage: { inputTokens: 8 },
      },
    ];
    render(<MessageTranscript messages={messages} />);
    const [completed, interrupted, failed] = screen
      .getAllByRole("article")
      .map((article) => within(article));
    await act(async () => {
      fireEvent.click(failed.getByRole("button", { name: "Copy response" }));
    });
    expect(failed.getByRole("status").textContent).toBe("Copied");
    expect(completed.getByText("Réponse")).toBeTruthy();
    expect(interrupted.getByRole("status").textContent).toBe("");
    await act(async () => {
      fireEvent.click(
        interrupted.getByRole("button", { name: "Copy response" }),
      );
    });
    expect(writeText.mock.calls).toEqual([["Saved text"], ["Partial answer"]]);
  });

  it("omits the action for active, empty, whitespace-only and user messages", () => {
    render(
      <MessageTranscript
        messages={[
          {
            id: "active",
            role: "assistant",
            status: "streaming",
            content: "In progress",
          },
          { id: "empty", role: "assistant", status: "failed", content: "" },
          {
            id: "blank",
            role: "assistant",
            status: "completed",
            content: " \n ",
          },
          {
            id: "user",
            role: "user",
            status: "completed",
            content: "Question",
          },
        ]}
      />,
    );
    expect(screen.queryByRole("button", { name: "Copy response" })).toBeNull();
  });
});
