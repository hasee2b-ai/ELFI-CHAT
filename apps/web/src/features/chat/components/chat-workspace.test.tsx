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
import { ChatServiceFailure } from "../types";
import { ChatWorkspace } from "./chat-workspace";

describe("chat workspace boundary", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  it("clears an obsolete attachment rejection on a compatible model change and keeps the draft", async () => {
    const submit = vi
      .fn()
      .mockRejectedValue(
        new ChatServiceFailure(
          "Remove the attached images or select a model that accepts images.",
          "IMAGE_INPUT_UNAVAILABLE",
        ),
      );
    render(
      <ChatWorkspace
        resetVersion={0}
        service={{ submit }}
        models={[
          {
            id: "flash",
            name: "Flash",
            preview: false,
            thinking: { kind: "unverified" },
          },
          {
            id: "lite",
            name: "Flash Lite",
            preview: false,
            imageInput: true,
            thinking: { kind: "unverified" },
          },
        ]}
      />,
    );
    const draft = screen.getByRole("textbox", { name: "Message ELFI CHAT" });
    fireEvent.change(draft, { target: { value: "Question to keep" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Your draft was kept.",
    );
    const option = screen.getByText("Flash Lite", { exact: true });
    const menu = option.closest('[role="menu"]');
    if (!menu) throw new Error("Missing model menu");
    Object.defineProperty(menu, "hidePopover", { value: vi.fn() });
    fireEvent.click(option);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(draft).toHaveProperty("value", "Question to keep");
  });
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

  it("announces automatic reasoning changes without showing a routine composer notice", async () => {
    const preference = vi.fn().mockRejectedValue(new Error("fixture failure"));
    const { container } = render(
      <ChatWorkspace
        resetVersion={0}
        service={{ submit: vi.fn() }}
        models={[
          {
            id: "lite",
            name: "Flash Lite",
            preview: false,
            imageInput: true,
            thinking: {
              kind: "effort",
              values: ["medium", "high"],
              default: "medium",
            },
          },
          {
            id: "flash",
            name: "Flash",
            preview: false,
            thinking: { kind: "effort", values: ["high"], default: "high" },
          },
        ]}
        onModelPreference={preference}
      />,
    );
    // jsdom does not implement native popovers. Exercise the option's handler directly.
    const option = screen.getByText("Flash", { exact: true });
    const menu = option.closest('[role="menu"]');
    if (!menu) throw new Error("Missing model menu");
    Object.defineProperty(menu, "hidePopover", { value: vi.fn() });
    fireEvent.click(option);
    expect(
      screen.getByRole("button", { name: "Reasoning effort: High" }),
    ).toBeTruthy();
    expect(
      screen
        .getByText("Reasoning changed to high.")
        .classList.contains("sr-only"),
    ).toBe(true);
    expect(container.querySelector(".composer-notice")).toBeNull();
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "Model preference could not be saved.",
    );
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

  it("keeps a draft and shows a safe error when a fixture service rejects before acceptance", async () => {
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
      expect(screen.getByRole("alert").textContent).toContain("draft was kept"),
    );
    expect(
      (
        screen.getByRole("textbox", {
          name: "Message ELFI CHAT",
        }) as HTMLTextAreaElement
      ).value,
    ).toBe("Question");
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

  it("keeps showing Thinking until nonblank answer text arrives", async () => {
    let emit: Parameters<ChatService["submit"]>[1] | undefined;
    let finish: (() => void) | undefined;
    const service: ChatService = {
      submit: async (_text, onEvent) => {
        emit = onEvent;
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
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
    act(() => emit?.({ type: "delta", messageId: "fixture", content: " \n" }));
    expect(screen.getByText("Thinking")).toBeTruthy();
    act(() =>
      emit?.({ type: "delta", messageId: "fixture", content: "Answer" }),
    );
    expect(screen.queryByText("Thinking")).toBeNull();
    expect(screen.getByText("Answer")).toBeTruthy();
    await act(async () => {
      emit?.({ type: "completed", messageId: "fixture" });
      finish?.();
    });
  });

  it("shows Stop during an active fixture and keeps the partial answer", async () => {
    let observedSignal: AbortSignal | undefined;
    const service: ChatService = {
      submit: async (_text, emit, options) => {
        observedSignal = options?.signal;
        emit({ type: "accepted" });
        emit({
          type: "delta",
          messageId: "assistant-stop",
          content: "Partial answer",
        });
        await new Promise<void>((resolve) =>
          options?.signal.addEventListener(
            "abort",
            () => {
              emit({
                type: "interrupted",
                messageId: "assistant-stop",
                reason: "Response stopped",
              });
              resolve();
            },
            { once: true },
          ),
        );
      },
    };
    render(
      <ChatWorkspace
        service={service}
        models={[
          {
            id: "fixture-model",
            name: "Fixture model",
            preview: false,
            thinking: { kind: "unverified" },
          },
        ]}
        resetVersion={0}
      />,
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: "Message ELFI CHAT" }),
      { target: { value: "Question" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() =>
      expect(screen.getByText("Partial answer")).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop response" }));
    await waitFor(() =>
      expect(
        screen.getByText("Generation stopped after", {
          selector: ".lattice-label",
        }),
      ).toBeTruthy(),
    );
    expect(observedSignal?.aborted).toBe(true);
    expect(screen.getByText("Partial answer")).toBeTruthy();
  });

  it("restores the draft when a service rejects before accepting it", async () => {
    const service: ChatService = {
      submit: async () => {
        throw new Error("fixture private error");
      },
    };
    render(<ChatWorkspace service={service} resetVersion={0} />);
    const textarea = screen.getByRole("textbox", { name: "Message ELFI CHAT" });
    fireEvent.change(textarea, { target: { value: "Keep this draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() =>
      expect((textarea as HTMLTextAreaElement).value).toBe("Keep this draft"),
    );
    expect(screen.queryByText("fixture private error")).toBeNull();
  });

  it("measures first text separately from total duration and starts a new timer for each run", async () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const runs: {
      emit: Parameters<ChatService["submit"]>[1];
      finish: () => void;
    }[] = [];
    const service: ChatService = {
      submit: async (_text, emit) =>
        new Promise<void>((resolve) => {
          runs.push({ emit, finish: resolve });
          emit({ type: "accepted" });
        }),
    };
    const view = render(<ChatWorkspace service={service} resetVersion={0} />);
    const draft = screen.getByRole("textbox", { name: "Message ELFI CHAT" });
    fireEvent.change(draft, { target: { value: "First question" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(
      view.container.querySelector('.lattice-loader[data-status="working"]'),
    ).toBeTruthy();
    expect(screen.getByText("Thinking")).toBeTruthy();
    now = 1450;
    act(() =>
      runs[0]?.emit({
        type: "delta",
        messageId: "fixture-1",
        content: "First answer",
      }),
    );
    expect(screen.getByText("First answer")).toBeTruthy();
    expect(
      screen.getByText("Responded in", { selector: ".lattice-label" }),
    ).toBeTruthy();
    expect(view.container.querySelector(".lattice-timer")?.textContent).toBe(
      "0.5s",
    );
    now = 1900;
    await act(async () => {
      runs[0]?.emit({ type: "completed", messageId: "fixture-1" });
      runs[0]?.finish();
    });
    expect(screen.getByText("Total response 0.9s")).toBeTruthy();
    expect(
      view.container.querySelector('.lattice-loader[data-status="working"]'),
    ).toBeNull();

    now = 3000;
    fireEvent.change(draft, { target: { value: "Second question" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(
      view.container.querySelectorAll('.lattice-loader[data-status="working"]'),
    ).toHaveLength(1);
    expect(
      view.container.querySelectorAll('.lattice-loader[data-status="done"]'),
    ).toHaveLength(1);
    now = 3100;
    await act(async () => {
      runs[1]?.emit({
        type: "failed",
        messageId: "fixture-2",
        reason: "Safe fixture failure",
      });
      runs[1]?.finish();
    });
    expect(
      screen.getByText("Failed after", { selector: ".lattice-label" }),
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "Safe fixture failure",
    );
    expect(view.container.querySelector(".message-error")).toBeTruthy();
    expect(view.container.querySelector(".chat-error")).toBeNull();
    expect(
      view.container.querySelectorAll('.lattice-loader[data-status="working"]'),
    ).toHaveLength(0);
    expect(screen.getByText("First answer")).toBeTruthy();
  });

  it("stops a generation before its first text delta without inventing a response", async () => {
    const service: ChatService = {
      submit: async (_text, emit, options) => {
        emit({ type: "accepted" });
        await new Promise<void>((resolve) =>
          options?.signal.addEventListener(
            "abort",
            () => {
              emit({
                type: "interrupted",
                messageId: "stopped",
                reason: "Response stopped",
              });
              resolve();
            },
            { once: true },
          ),
        );
      },
    };
    const view = render(
      <ChatWorkspace
        service={service}
        models={[
          {
            id: "fixture-model",
            name: "Fixture model",
            preview: false,
            thinking: { kind: "unverified" },
          },
        ]}
        resetVersion={0}
      />,
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: "Message ELFI CHAT" }),
      {
        target: { value: "Stop before answer" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(
      view.container.querySelector('.lattice-loader[data-status="working"]'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop response" }));
    await waitFor(() =>
      expect(
        screen.getByText("Generation stopped after", {
          selector: ".lattice-label",
        }),
      ).toBeTruthy(),
    );
    expect(view.container.querySelector(".assistant-markdown")).toBeNull();
    expect(
      view.container.querySelector('.lattice-loader[data-status="working"]'),
    ).toBeNull();
  });
});
