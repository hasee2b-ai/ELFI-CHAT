// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MessageComposer, canSubmit } from "./message-composer";

function Harness({
  available = true,
  onSubmit = vi.fn(),
}: {
  available?: boolean;
  onSubmit?: () => void;
}) {
  const [value, setValue] = useState("");
  return (
    <MessageComposer
      value={value}
      onChange={setValue}
      onSubmit={onSubmit}
      available={available}
      busy={false}
    />
  );
}

describe("message composer", () => {
  afterEach(cleanup);
  it("rejects blank and unavailable submissions", () => {
    expect(canSubmit(" \n ", true, false)).toBe(false);
    expect(canSubmit("hello", false, false)).toBe(false);
    expect(canSubmit("hello", true, true)).toBe(false);
  });

  it("keeps an editable draft when generation is unavailable", () => {
    const submit = vi.fn();
    render(<Harness available={false} onSubmit={submit} />);
    const textarea = screen.getByRole("textbox", { name: "Message ELFI CHAT" });
    fireEvent.change(textarea, { target: { value: "A real draft" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect((textarea as HTMLTextAreaElement).value).toBe("A real draft");
    expect(
      screen
        .getByRole("button", { name: "Send message" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(submit).not.toHaveBeenCalled();
  });

  it("submits with Enter but preserves Shift+Enter and IME composition", () => {
    const submit = vi.fn();
    render(<Harness onSubmit={submit} />);
    const textarea = screen.getByRole("textbox", { name: "Message ELFI CHAT" });
    fireEvent.change(textarea, {
      target: { value: "First line\nSecond line" },
    });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(textarea, { key: "Enter", isComposing: true });
    expect(submit).not.toHaveBeenCalled();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("blocks image input and retained drafts until the model supports images", () => {
    const file = new File(["fixture"], "draft.png", { type: "image/png" });
    const image = { id: "fixture", filename: file.name };
    const imageDraft = {
      items: [{ key: image.id, filename: image.filename, saved: image }],
      images: [image],
      error: "",
      uploading: false,
      add: vi.fn(),
      remove: vi.fn(),
      reset: vi.fn(),
    };
    const submit = vi.fn();
    const composer = (imageInput: boolean) => (
      <MessageComposer
        value="Describe this"
        imageDraft={imageDraft}
        imageInput={imageInput}
        onChange={vi.fn()}
        onSubmit={submit}
        available
        busy={false}
      />
    );
    const view = render(composer(false));
    const textarea = screen.getByRole("textbox", { name: "Message ELFI CHAT" });
    const clipboardData = {
      getData: () => "",
      items: [{ kind: "file", getAsFile: () => file }],
    };
    expect(screen.queryByRole("button", { name: "Attach images" })).toBeNull();
    expect(view.container.querySelector('input[type="file"]')).toBeNull();
    expect(screen.getByRole("button", { name: "View draft.png" })).toBeTruthy();
    fireEvent.drop(textarea, { dataTransfer: { files: [file] } });
    fireEvent.paste(textarea, { clipboardData });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(imageDraft.add).not.toHaveBeenCalled();
    expect(imageDraft.reset).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();

    view.rerender(composer(true));
    const picker = screen.getByRole("button", { name: "Attach images" });
    expect(picker.hasAttribute("disabled")).toBe(false);
    fireEvent.paste(textarea, { clipboardData });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(imageDraft.add).toHaveBeenCalledExactlyOnceWith([file]);
    expect(submit).toHaveBeenCalledOnce();
  });

  it("expands the textarea to a capped height", () => {
    render(<Harness />);
    const textarea = screen.getByRole("textbox", { name: "Message ELFI CHAT" });
    Object.defineProperty(textarea, "scrollHeight", {
      configurable: true,
      value: 300,
    });
    fireEvent.change(textarea, {
      target: { value: "A long\nmultiline\ndraft" },
    });
    expect((textarea as HTMLTextAreaElement).style.height).toBe("208px");
  });
});
