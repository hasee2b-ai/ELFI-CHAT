// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeBlock } from "./code-block";

describe("code block", () => {
  afterEach(cleanup);

  it("copies the original source and announces success", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(
      <CodeBlock language="typescript" code={"const value = '<unsafe>';"} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("const value = '<unsafe>';"),
    );
    expect(screen.getByRole("status").textContent).toBe(
      "Code copied to clipboard",
    );
  });

  it("reports a clipboard failure without losing the displayed code", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {
          throw new Error("denied");
        }),
      },
    });
    render(<CodeBlock code="keep this source" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "Could not copy code",
      ),
    );
    expect(screen.getByText("keep this source")).toBeTruthy();
  });
});
